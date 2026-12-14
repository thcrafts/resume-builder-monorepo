"""MongoDB (source of truth) + Typesense (search index) persistence."""

from __future__ import annotations

import hashlib
import os
import re
import socket
from datetime import datetime, timedelta

from pymongo import ASCENDING, DESCENDING, MongoClient, ReturnDocument, UpdateOne
from pymongo.errors import DuplicateKeyError, PyMongoError

from .company_names import is_slug_like, prettify_slug
from .compat import UTC
from .config import RunnerConfig
from .filters import EMEA_RE, clean_url, order_regions

JOBS = "jobs"
RUNS = "collector_runs"
STATE = "collector_state"
BOARDS = "collector_boards"
COMPANY_NAMES = "company_names"
TYPESENSE_COLLECTION = "jobs"
INDEX_BATCH = 500
INDEX_DELETE_BATCH = 100
REJECTED_IDS_CAP = 1500
LEASE_TTL = timedelta(minutes=3)
# Bump when the shape or content of indexed documents changes: recent jobs are re-pushed.
INDEX_VERSION = 3
COMPANY_MIGRATION = "company_names_v2"
URL_CLEAN_MIGRATION = "url_clean_v1"
EMEA_MIGRATION = "regions_emea_v1"
# Fields shown in search results: re-index only when one of these changes.
INDEXED_FIELDS = ("title", "company", "location", "regions", "salary", "employmentType", "postedAt", "url")

TYPESENSE_SCHEMA = {
    "name": TYPESENSE_COLLECTION,
    "fields": [
        {"name": "title", "type": "string"},
        {"name": "company", "type": "string", "facet": True},
        {"name": "location", "type": "string", "optional": True},
        {"name": "regions", "type": "string[]", "facet": True},
        {"name": "platform", "type": "string", "facet": True},
        {"name": "postedAt", "type": "int64", "sort": True},
        {"name": "postedDate", "type": "string", "facet": True},
        {"name": "firstSeenAt", "type": "int64", "sort": True},
        {"name": "hasSalary", "type": "bool", "facet": True},
        {"name": "closed", "type": "bool", "facet": True},
        {"name": "employmentType", "type": "string", "facet": True, "optional": True},
    ],
    "default_sorting_field": "postedAt",
    "token_separators": ["-", "/", "+", "."],
}

_NORM = re.compile(r"[^a-z0-9]+")


def norm(text: str) -> str:
    return _NORM.sub(" ", (text or "").lower()).strip()


def dedup_key(row: dict) -> str:
    return f"{row['platform'].casefold()}|{row['board_slug'].casefold()}|{row['job_id'] or row['url']}"


def job_id_for(row: dict) -> str:
    return hashlib.sha1(dedup_key(row).encode("utf-8")).hexdigest()[:32]


def platform_key(platform: str) -> str:
    """'Breezy HR' / 'breezyhr' -> 'breezy'; 'SmartRecruiters' -> 'smartrecruiters'."""
    key = (platform or "").lower().replace(" ", "")
    return "breezy" if key in ("breezyhr", "breezy") else key


def board_key(board) -> str:
    return f"{platform_key(board[0])}|{board[2].lower()}"


def canonical_url(url: str) -> str:
    """Comparison key: time-valued params removed, case-insensitive, no trailing slash."""
    return clean_url(url).lower().rstrip("/")


def fingerprint(row: dict) -> str:
    day = row["posted_at"].date().isoformat() if row.get("posted_at") else ""
    return hashlib.sha1(f"{norm(row['company'])}|{norm(row['title'])}|{day}".encode()).hexdigest()


def _earliest(a: datetime | None, b: datetime | None) -> datetime | None:
    if a and b:
        return min(a, b)
    return a or b


def _url_owner_rank(doc: dict) -> tuple:
    """Which stored job owns a URL: a visible one first, then the oldest."""
    first = doc.get("postedAt") or doc.get("firstSeenAt") or datetime.max.replace(tzinfo=UTC)
    return (doc.get("duplicateOf") is not None, first)


def pid_alive(pid: int) -> bool:
    if os.name == "nt":
        # os.kill(pid, 0) on Windows sends CTRL+C; query the process instead.
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        code = ctypes.c_ulong()
        kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        kernel32.CloseHandle(handle)
        return code.value == 259  # STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _epoch(dt: datetime | None) -> int:
    return int(dt.timestamp()) if dt else 0


def _same(a, b) -> bool:
    if isinstance(a, datetime) and isinstance(b, datetime):
        return int(a.timestamp()) == int(b.timestamp())
    return a == b


class Store:
    def __init__(self, cfg: RunnerConfig):
        self.cfg = cfg
        self.client = MongoClient(cfg.database_url, serverSelectionTimeoutMS=10_000, tz_aware=True)
        try:
            self.db = self.client.get_default_database()
        except Exception:  # noqa: BLE001 - URI without a database name
            self.db = self.client["ResumeBuilder"]
        self.jobs = self.db[JOBS]
        self.runs = self.db[RUNS]
        self.state = self.db[STATE]
        self.boards = self.db[BOARDS]
        self.company_names = self.db[COMPANY_NAMES]
        self.typesense = None
        self._typesense_ready = False
        self.instance_id = f"{socket.gethostname()}:{os.getpid()}"

    # --- setup -----------------------------------------------------------

    def ensure_indexes(self) -> None:
        self.jobs.create_index([("postedAt", DESCENDING)])
        self.jobs.create_index([("platform", ASCENDING), ("boardSlug", ASCENDING), ("postedAt", DESCENDING)])
        self.jobs.create_index([("platformKey", ASCENDING), ("boardSlug", ASCENDING), ("postedAt", DESCENDING)])
        self.jobs.create_index("fingerprint")
        self.jobs.create_index("canonicalUrl")
        self.jobs.create_index([("indexed", ASCENDING)], partialFilterExpression={"indexed": False})
        self.runs.create_index([("startedAt", DESCENDING)])
        self.boards.create_index([("nextDueAt", ASCENDING)])

    def connect_typesense(self) -> bool:
        """Create the collection if needed. Failure is non-fatal: Mongo keeps the
        data and unindexed documents are pushed once Typesense is back."""
        try:
            import typesense
            from typesense.exceptions import ObjectNotFound

            if self.typesense is None:
                self.typesense = typesense.Client({
                    "nodes": [{
                        "host": self.cfg.typesense_host,
                        "port": str(self.cfg.typesense_port),
                        "protocol": self.cfg.typesense_protocol,
                    }],
                    "api_key": self.cfg.typesense_api_key,
                    "connection_timeout_seconds": 10,
                    "num_retries": 2,
                })
            try:
                self.typesense.collections[TYPESENSE_COLLECTION].retrieve()
            except ObjectNotFound:
                self.typesense.collections.create(TYPESENSE_SCHEMA)
                self._mark_recent_unindexed()
                print("[store] created Typesense collection 'jobs'", flush=True)
            if self.get_state("typesense_index_version") != INDEX_VERSION:
                self._mark_recent_unindexed()
                self.set_state("typesense_index_version", INDEX_VERSION)
                print(f"[store] search index format v{INDEX_VERSION}: re-indexing recent jobs", flush=True)
            self._typesense_ready = True
        except Exception as exc:  # noqa: BLE001
            if self._typesense_ready or self.typesense is None:
                print(f"[store] Typesense unavailable ({type(exc).__name__}: {str(exc)[:120]}); "
                      "jobs are stored in Mongo and indexed later", flush=True)
            self._typesense_ready = False
        return self._typesense_ready

    def _mark_recent_unindexed(self) -> None:
        since = datetime.now(UTC) - timedelta(days=45)
        self.jobs.update_many({"postedAt": {"$gte": since}, "duplicateOf": None}, {"$set": {"indexed": False}})

    # --- single instance -------------------------------------------------

    def acquire_lease(self) -> bool:
        """Only one collector may run at a time (e.g. `npm run dev` in two terminals)."""
        now = datetime.now(UTC)
        stale_owner = self._dead_local_owner()
        owners = [self.instance_id] + ([stale_owner] if stale_owner else [])
        try:
            doc = self.state.find_one_and_update(
                {"_id": "lease", "$or": [{"expiresAt": {"$lt": now}}, {"owner": {"$in": owners}}]},
                {"$set": {"owner": self.instance_id, "expiresAt": now + LEASE_TTL, "renewedAt": now}},
                upsert=True, return_document=ReturnDocument.AFTER,
            )
            return bool(doc and doc.get("owner") == self.instance_id)
        except DuplicateKeyError:
            return False  # another live instance holds it

    def _dead_local_owner(self) -> str | None:
        """A lease held by a killed process on this machine can be taken over at once."""
        holder = self.lease_holder()
        if not holder or holder == self.instance_id:
            return None
        host, _, pid = holder.rpartition(":")
        if host != socket.gethostname() or not pid.isdigit():
            return None
        return None if pid_alive(int(pid)) else holder

    def release_lease(self) -> None:
        self.state.delete_one({"_id": "lease", "owner": self.instance_id})

    def lease_holder(self) -> str | None:
        doc = self.state.find_one({"_id": "lease"})
        return doc.get("owner") if doc else None

    # --- per-board checkpoints -------------------------------------------

    def load_checkpoints(self) -> dict[str, dict]:
        """Lightweight scheduling state for every board (rejected ids excluded)."""
        projection = {"rejectedIds": 0}
        out = {}
        for doc in self.boards.find({}, projection):
            # Legacy dead-board docs only had failures/skipUntil.
            if "nextDueAt" not in doc and doc.get("skipUntil"):
                doc["nextDueAt"] = doc["skipUntil"]
            out[doc["_id"]] = doc
        return out

    def board_scan_state(self, board, since: datetime) -> tuple[dict[str, str], set[str]]:
        """Jobs already stored for this board (externalId/url -> _id) and ids
        whose detail call already proved them irrelevant."""
        known: dict[str, str] = {}
        # Recent jobs plus every still-open job of the board, whatever its date, so
        # a posting the ATS re-dated is still recognised and keeps its first day.
        query = {"platformKey": platform_key(board[0]), "boardSlug": board[2],
                 "$or": [{"postedAt": {"$gte": since}}, {"closedAt": None}]}
        for doc in self.jobs.find(query, {"_id": 1, "externalId": 1, "canonicalUrl": 1}):
            if doc.get("externalId"):
                known[str(doc["externalId"])] = doc["_id"]
            if doc.get("canonicalUrl"):
                known[doc["canonicalUrl"]] = doc["_id"]
        cp = self.boards.find_one({"_id": board_key(board)}, {"rejectedIds": 1}) or {}
        return known, set(cp.get("rejectedIds") or [])

    def save_checkpoints(self, updates: list[tuple[str, dict, list[str]]]) -> None:
        """Bulk-write (key, fields, newly rejected ids) after a batch of boards."""
        if not updates:
            return
        ops = []
        for key, fields, rejected in updates:
            update: dict = {"$set": fields, "$unset": {"skipUntil": ""}}
            if rejected:
                update["$push"] = {"rejectedIds": {"$each": rejected[-REJECTED_IDS_CAP:], "$slice": -REJECTED_IDS_CAP}}
            ops.append(UpdateOne({"_id": key}, update, upsert=True))
        self.boards.bulk_write(ops, ordered=False)

    def touch_seen(self, ids: set[str]) -> None:
        """Known jobs seen again: refresh lastSeenAt; reopen ones flagged closed."""
        if not ids:
            return
        now = datetime.now(UTC)
        ids = list(ids)
        self.jobs.update_many({"_id": {"$in": ids}}, {"$set": {"lastSeenAt": now}})
        self.jobs.update_many({"_id": {"$in": ids}, "closedAt": {"$ne": None}},
                              {"$set": {"closedAt": None, "indexed": False}})

    # --- writes ----------------------------------------------------------

    def save_board(self, board, rows: list[dict], scanned_ok: bool, since: datetime,
                   seen_ids: set[str] | None = None, metrics: dict | None = None) -> int:
        """Upsert one board's matches, then flag vanished postings as closed."""
        platform, _company, slug = board
        written = self._upsert(rows, metrics)
        saved = len(written)
        present = written | (seen_ids or set())
        self.touch_seen(seen_ids or set())
        if scanned_ok:
            query = {"platformKey": platform_key(platform), "boardSlug": slug,
                     "postedAt": {"$gte": since}, "closedAt": None, "_id": {"$nin": list(present)}}
            closed_ids = [d["_id"] for d in self.jobs.find(query, {"_id": 1}).limit(500)]
            if closed_ids:
                self.jobs.update_many({"_id": {"$in": closed_ids}},
                                      {"$set": {"closedAt": datetime.now(UTC), "indexed": False}})
        return saved

    def close_expired_feed_jobs(self, platform: str, now: datetime) -> int:
        result = self.jobs.update_many(
            {"platformKey": platform, "expiresAt": {"$lte": now}, "closedAt": None},
            {"$set": {"closedAt": now, "indexed": False}},
        )
        return result.modified_count

    def latest_posted_at(self) -> datetime | None:
        """Posting time of the newest job collected so far (future dates ignored)."""
        doc = self.jobs.find_one({"postedAt": {"$lte": datetime.now(UTC)}}, {"postedAt": 1},
                                 sort=[("postedAt", DESCENDING)])
        return doc["postedAt"] if doc else None

    def upsert(self, rows: list[dict], metrics: dict | None = None) -> int:
        return len(self._upsert(rows, metrics))

    def _upsert(self, rows: list[dict], metrics: dict | None = None) -> set[str]:
        """Save rows; returns the _ids written.

        One posting URL is one job: a row whose URL is already stored (any
        board, any id, any date) updates that job instead of adding another.
        A job stays on the day it was first posted: a later or refreshed
        posting date never moves it.
        """
        if not rows:
            return set()
        now = datetime.now(UTC)
        by_url: dict[str, dict] = {}
        docs: dict[str, dict] = {}
        for row in rows:
            _id = job_id_for(row)
            doc = {
                "_id": _id,
                "platform": row["platform"],
                "platformKey": platform_key(row["platform"]),
                "boardSlug": row["board_slug"],
                "externalId": row["job_id"],
                "company": row["company"],
                "companySlug": row.get("company_slug") or row["board_slug"],
                "companySource": row.get("company_source") or "ats",
                "title": row["title"],
                "location": row["location"],
                "regions": row["regions"],
                "url": row["url"],
                "canonicalUrl": canonical_url(row["url"]),
                "postedAt": row["posted_at"],
                "dateOnly": row["date_only"],
                "dateSource": row["date_source"],
                "description": row["description"],
                "salary": row["salary"],
                "employmentType": row["employment_type"],
            }
            if row.get("expires_at"):
                doc["expiresAt"] = row["expires_at"]
            # Same URL twice in one batch: keep one, on the earlier day.
            twin = by_url.get(doc["canonicalUrl"]) if doc["canonicalUrl"] else None
            if twin:
                twin["postedAt"] = _earliest(twin["postedAt"], doc["postedAt"])
                continue
            docs[_id] = doc
            if doc["canonicalUrl"]:
                by_url[doc["canonicalUrl"]] = doc

        fields = {**{f: 1 for f in INDEXED_FIELDS}, "closedAt": 1, "duplicateOf": 1, "indexed": 1,
                  "companySource": 1, "canonicalUrl": 1, "firstSeenAt": 1}
        existing = {d["_id"]: d for d in self.jobs.find({"_id": {"$in": list(docs)}}, fields)}

        # A new id whose URL is already stored: write onto the stored job.
        urls = [d["canonicalUrl"] for i, d in docs.items() if i not in existing and d["canonicalUrl"]]
        stored_by_url: dict[str, dict] = {}
        if urls:
            for other in self.jobs.find({"canonicalUrl": {"$in": urls}}, fields):
                cur = stored_by_url.get(other["canonicalUrl"])
                if cur is None or _url_owner_rank(other) < _url_owner_rank(cur):
                    stored_by_url[other["canonicalUrl"]] = other
        merged: dict[str, dict] = {}
        for _id, doc in docs.items():
            stored = None if _id in existing else stored_by_url.get(doc["canonicalUrl"])
            if stored:
                # Keep the stored job's identity (board, external id); refresh the rest.
                for key in ("platform", "platformKey", "boardSlug", "externalId", "companySlug"):
                    doc.pop(key)
                doc.pop("expiresAt", None)
                doc["_id"] = stored["_id"]
                existing[stored["_id"]] = stored
            target = merged.get(doc["_id"])
            if target:  # two rows landed on the same stored job
                target["postedAt"] = _earliest(target["postedAt"], doc["postedAt"])
                continue
            merged[doc["_id"]] = doc

        for _id, doc in merged.items():
            old = existing.get(_id)
            if old and old.get("postedAt"):
                doc["postedAt"] = _earliest(old["postedAt"], doc["postedAt"])
            doc["fingerprint"] = fingerprint({**doc, "posted_at": doc["postedAt"]})

        # Cross-board duplicates (different URL, same company + title + day):
        # the first-seen document stays primary.
        fps = [d["fingerprint"] for d in merged.values()]
        mine = list(merged)
        primaries: dict[str, str] = {}
        for other in self.jobs.find(
            {"fingerprint": {"$in": fps}, "_id": {"$nin": mine}, "duplicateOf": None},
            {"_id": 1, "fingerprint": 1},
        ):
            primaries.setdefault(other["fingerprint"], other["_id"])

        ops = []
        new_jobs = 0
        for _id, doc in merged.items():
            old = existing.get(_id)
            duplicate_of = primaries.get(doc["fingerprint"])
            if old and old.get("duplicateOf") and not duplicate_of:
                duplicate_of = old["duplicateOf"]  # an older URL duplicate stays hidden
            if not duplicate_of:
                primaries.setdefault(doc["fingerprint"], _id)
                new_jobs += int(old is None)
            if old and old.get("companySource") in ("jsonld", "ats") and doc["companySource"] == "heuristic":
                # Never downgrade a verified name (e.g. one the backend learned from JSON-LD).
                doc["company"] = old.get("company", doc["company"])
                doc["companySource"] = old["companySource"]
            changed = (
                old is None
                or old.get("closedAt") is not None
                or old.get("duplicateOf") != duplicate_of
                or any(not _same(old.get(f), doc.get(f)) for f in INDEXED_FIELDS)
            )
            description = doc.pop("description")
            update = {
                "$set": {**doc, "lastSeenAt": now, "closedAt": None, "duplicateOf": duplicate_of},
                "$setOnInsert": {"firstSeenAt": now},
            }
            update["$set"].pop("_id")
            if changed:
                update["$set"]["indexed"] = False
            if description:
                # Never overwrite an AI-enriched description with an empty one.
                update["$set"]["description"] = description
                update["$set"]["descriptionSource"] = "ats"
            else:
                update["$setOnInsert"]["description"] = ""
                update["$setOnInsert"]["descriptionSource"] = None
            ops.append(UpdateOne({"_id": _id}, update, upsert=True))
        self.jobs.bulk_write(ops, ordered=False)
        if metrics is not None:
            metrics["newJobs"] = new_jobs
        return set(merged)

    # --- one-time migrations ---------------------------------------------

    def migrate_clean_urls(self) -> int:
        """Remove time-valued query params from links stored before clean_url existed."""
        if self.get_state(URL_CLEAN_MIGRATION):
            return 0
        ops = []
        for doc in self.jobs.find({"url": {"$regex": r"\?"}}, {"url": 1, "canonicalUrl": 1}):
            url = clean_url(doc["url"])
            if url != doc["url"] or canonical_url(url) != doc.get("canonicalUrl"):
                ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": {
                    "url": url, "canonicalUrl": canonical_url(url), "indexed": False}}))
        if ops:
            self.jobs.bulk_write(ops, ordered=False)
        self.set_state(URL_CLEAN_MIGRATION, datetime.now(UTC))
        return len(ops)

    def migrate_emea_regions(self) -> int:
        """Tag jobs stored before the EMEA region existed.

        Only adds the tag: the stored location is not everything ``regions()``
        saw (other locations, the description), so existing tags stay.
        """
        if self.get_state(EMEA_MIGRATION):
            return 0
        ops = []
        for doc in self.jobs.find({"regions": {"$nin": ["Worldwide", "EMEA"]}}, {"location": 1, "regions": 1}):
            if not EMEA_RE.search(doc.get("location") or ""):
                continue
            found = {r for r in doc.get("regions") or [] if r != "Unspecified"} | {"EMEA"}
            ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": {"regions": order_regions(found), "indexed": False}}))
        for i in range(0, len(ops), 1000):
            self.jobs.bulk_write(ops[i:i + 1000], ordered=False)
        self.set_state(EMEA_MIGRATION, datetime.now(UTC))
        return len(ops)

    def migrate_company_names(self, names) -> int:
        """Rewrite slug-style company names stored before name resolution existed."""
        if self.get_state(COMPANY_MIGRATION):
            return 0
        changed = 0
        ops = []

        def old_display(text: str) -> str:
            # What the previous collector produced from a slug ("aamc" -> "Aamc").
            return " ".join(w.capitalize() for w in re.split(r"[-_.]+", text.lower()) if w)

        for doc in self.jobs.find({"$or": [{"companySource": {"$exists": False}}, {"companySource": "directory"}]},
                                  {"company": 1, "platformKey": 1, "boardSlug": 1, "companySource": 1}):
            raw = doc.get("company") or ""
            slug = doc.get("boardSlug") or raw
            if doc.get("companySource") == "directory" and raw != old_display(raw):
                continue  # a real directory name
            cached = names.cached(doc.get("platformKey") or "", slug)
            if cached:
                name, source = cached["name"], cached.get("source", "heuristic")
            elif is_slug_like(raw) or raw == old_display(slug) or raw == old_display(raw):
                name, source = prettify_slug(raw or slug), "heuristic"
            else:
                name, source = raw, "directory"
            fields = {"companySlug": slug, "companySource": source}
            if name != raw:
                fields.update(company=name, indexed=False)
                changed += 1
            ops.append(UpdateOne({"_id": doc["_id"]}, {"$set": fields}))
            if len(ops) >= 1000:
                self.jobs.bulk_write(ops, ordered=False)
                ops = []
        if ops:
            self.jobs.bulk_write(ops, ordered=False)
        self.set_state(COMPANY_MIGRATION, datetime.now(UTC))
        return changed

    def apply_company_name(self, board, name: str, source: str) -> None:
        """Propagate a newly resolved name to jobs already stored for the board."""
        query = {"platformKey": platform_key(board[0]), "boardSlug": board[2], "company": {"$ne": name},
                 "companySource": {"$nin": ["ats", "jsonld"]} if source == "heuristic" else {"$exists": True}}
        self.jobs.update_many(query, {"$set": {"company": name, "companySource": source, "indexed": False}})

    # --- search index ----------------------------------------------------

    def index_pending(self, limit: int = 5000) -> int:
        """Push documents flagged ``indexed: False`` to Typesense."""
        if not self._typesense_ready and not self.connect_typesense():
            return 0
        pushed = 0
        projection = dict.fromkeys((
            "duplicateOf", "postedAt", "title", "company", "url", "location", "regions",
            "platform", "firstSeenAt", "salary", "closedAt", "employmentType",
        ), 1)
        while pushed < limit:
            batch = list(self.jobs.find({"indexed": False}, projection).limit(min(INDEX_BATCH, limit - pushed)))
            if not batch:
                break
            upserts, deletes = [], []
            for d in batch:
                if d.get("duplicateOf") or not d.get("postedAt"):
                    deletes.append(d["_id"])
                    continue
                upserts.append({
                    "id": d["_id"],
                    "title": d["title"],
                    "company": d["company"],
                    "url": d.get("url") or "",  # stored, not indexed
                    "location": d.get("location") or "",
                    "regions": d.get("regions") or ["Unspecified"],
                    "platform": d["platform"],
                    "postedAt": _epoch(d["postedAt"]),
                    "postedDate": d["postedAt"].date().isoformat(),
                    "firstSeenAt": _epoch(d.get("firstSeenAt")),
                    "hasSalary": bool(d.get("salary")),
                    "closed": d.get("closedAt") is not None,
                    **({"employmentType": d["employmentType"]} if d.get("employmentType") else {}),
                })
            try:
                collection = self.typesense.collections[TYPESENSE_COLLECTION]
                ok_ids = set()
                if upserts:
                    results = collection.documents.import_(upserts, {"action": "upsert"})
                    for doc, res in zip(upserts, results, strict=False):
                        if not res.get("success"):
                            print(f"[store] index error {doc['id']}: {res.get('error')}", flush=True)
                        ok_ids.add(doc["id"])  # do not retry malformed docs forever
                for offset in range(0, len(deletes), INDEX_DELETE_BATCH):
                    ids = deletes[offset:offset + INDEX_DELETE_BATCH]
                    values = ",".join(f"`{job_id}`" for job_id in ids)
                    collection.documents.delete({"filter_by": f"id:[{values}]"})
                    ok_ids.update(ids)
            except Exception as exc:  # noqa: BLE001
                print(f"[store] Typesense import failed: {type(exc).__name__}: {str(exc)[:120]}", flush=True)
                self._typesense_ready = False
                return pushed
            self.jobs.update_many({"_id": {"$in": list(ok_ids)}}, {"$set": {"indexed": True}})
            pushed += len(batch)
        return pushed

    # --- run records -----------------------------------------------------

    def mark_interrupted_runs(self) -> int:
        """Runs left 'running' by a killed process become 'interrupted'."""
        count = 0
        for run in self.runs.find({"status": "running"}, {"lastProgressAt": 1, "startedAt": 1, "instance": 1}):
            if run.get("instance") == self.instance_id:
                continue
            self.runs.update_one({"_id": run["_id"]}, {"$set": {
                "status": "interrupted",
                "finishedAt": run.get("lastProgressAt") or run.get("startedAt"),
            }})
            count += 1
        return count

    def start_run(self, **fields) -> object:
        now = datetime.now(UTC)
        return self.runs.insert_one({
            "startedAt": now, "finishedAt": None, "status": "running", "instance": self.instance_id,
            "lastProgressAt": now, "boards": 0, "boardsChecked": 0, "jobsUpserted": 0,
            "detailsSkipped": 0, "errors": 0, "errorSamples": [], **fields,
        }).inserted_id

    def update_run(self, run_id, **fields) -> None:
        try:
            self.runs.update_one({"_id": run_id}, {"$set": {**fields, "lastProgressAt": datetime.now(UTC)}})
            self.set_state("last_active_at", datetime.now(UTC))
        except PyMongoError as exc:
            print(f"[store] run update failed: {exc}", flush=True)

    # --- key/value state -------------------------------------------------

    def get_state(self, key: str):
        doc = self.state.find_one({"_id": key})
        return doc.get("value") if doc else None

    def set_state(self, key: str, value) -> None:
        self.state.update_one({"_id": key}, {"$set": {"value": value}}, upsert=True)
