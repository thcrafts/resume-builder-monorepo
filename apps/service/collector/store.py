"""MongoDB (source of truth) + Typesense (search index) persistence."""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime, timedelta

from pymongo import ASCENDING, DESCENDING, MongoClient, UpdateOne
from pymongo.errors import PyMongoError

from .config import RunnerConfig

JOBS = "jobs"
RUNS = "collector_runs"
STATE = "collector_state"
BOARDS = "collector_boards"
DEAD_BOARD_SKIP_DAYS = 7
TYPESENSE_COLLECTION = "jobs"
INDEX_BATCH = 500
# Bump when the shape of indexed documents changes: every recent job is re-pushed.
INDEX_VERSION = 2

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


def canonical_url(url: str) -> str:
    return (url or "").strip().lower().rstrip("/")


def fingerprint(row: dict) -> str:
    day = row["posted_at"].date().isoformat() if row.get("posted_at") else ""
    return hashlib.sha1(f"{norm(row['company'])}|{norm(row['title'])}|{day}".encode()).hexdigest()


def _epoch(dt: datetime | None) -> int:
    return int(dt.timestamp()) if dt else 0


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
        self.typesense = None
        self._typesense_ready = False

    # --- setup -----------------------------------------------------------

    def ensure_indexes(self) -> None:
        self.jobs.create_index([("postedAt", DESCENDING)])
        self.jobs.create_index([("platform", ASCENDING), ("boardSlug", ASCENDING), ("postedAt", DESCENDING)])
        self.jobs.create_index("fingerprint")
        self.jobs.create_index("canonicalUrl")
        self.jobs.create_index([("indexed", ASCENDING)], partialFilterExpression={"indexed": False})
        self.runs.create_index([("startedAt", DESCENDING)])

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
                # Fresh index (e.g. volume wiped): re-index everything recent.
                since = datetime.now(UTC) - timedelta(days=45)
                self.jobs.update_many({"postedAt": {"$gte": since}, "duplicateOf": None}, {"$set": {"indexed": False}})
                print("[store] created Typesense collection 'jobs'", flush=True)
            if self.get_state("typesense_index_version") != INDEX_VERSION:
                since = datetime.now(UTC) - timedelta(days=45)
                self.jobs.update_many({"postedAt": {"$gte": since}, "duplicateOf": None}, {"$set": {"indexed": False}})
                self.set_state("typesense_index_version", INDEX_VERSION)
                print(f"[store] search index format v{INDEX_VERSION}: re-indexing recent jobs", flush=True)
            self._typesense_ready = True
        except Exception as exc:  # noqa: BLE001
            if self._typesense_ready or self.typesense is None:
                print(f"[store] Typesense unavailable ({type(exc).__name__}: {str(exc)[:120]}); "
                      "jobs are stored in Mongo and indexed later", flush=True)
            self._typesense_ready = False
        return self._typesense_ready

    # --- writes ----------------------------------------------------------

    def save_board(self, board, rows: list[dict], scanned_ok: bool, since: datetime) -> int:
        """Upsert one board's matches, then flag vanished postings as closed."""
        platform, _company, slug = board
        saved = self.upsert(rows)
        if scanned_ok:
            ids = [job_id_for(r) for r in rows]
            query = {"platformKey": platform_key(platform), "boardSlug": slug,
                     "postedAt": {"$gte": since}, "closedAt": None, "_id": {"$nin": ids}}
            closed_ids = [d["_id"] for d in self.jobs.find(query, {"_id": 1}).limit(500)]
            if closed_ids:
                self.jobs.update_many({"_id": {"$in": closed_ids}},
                                      {"$set": {"closedAt": datetime.now(UTC), "indexed": False}})
        return saved

    def upsert(self, rows: list[dict]) -> int:
        if not rows:
            return 0
        now = datetime.now(UTC)
        docs: dict[str, dict] = {}
        for row in rows:
            _id = job_id_for(row)
            docs[_id] = {
                "_id": _id,
                "platform": row["platform"],
                "platformKey": platform_key(row["platform"]),
                "boardSlug": row["board_slug"],
                "externalId": row["job_id"],
                "company": row["company"],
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
                "fingerprint": fingerprint(row),
            }

        # Cross-board duplicates: the same posting on another board (or the
        # Workable global feed) keeps the first-seen document as primary.
        fps = [d["fingerprint"] for d in docs.values()]
        urls = [d["canonicalUrl"] for d in docs.values() if d["canonicalUrl"]]
        primaries: dict[str, str] = {}
        for other in self.jobs.find(
            {"$or": [{"fingerprint": {"$in": fps}}, {"canonicalUrl": {"$in": urls}}],
             "_id": {"$nin": list(docs)}, "duplicateOf": None},
            {"_id": 1, "fingerprint": 1, "canonicalUrl": 1},
        ):
            primaries.setdefault("fp:" + other["fingerprint"], other["_id"])
            if other.get("canonicalUrl"):
                primaries.setdefault("url:" + other["canonicalUrl"], other["_id"])

        ops = []
        for _id, doc in docs.items():
            duplicate_of = primaries.get("fp:" + doc["fingerprint"]) or primaries.get("url:" + doc["canonicalUrl"])
            if not duplicate_of:
                primaries.setdefault("fp:" + doc["fingerprint"], _id)
                primaries.setdefault("url:" + doc["canonicalUrl"], _id)
            description = doc.pop("description")
            update = {
                "$set": {**doc, "lastSeenAt": now, "closedAt": None, "duplicateOf": duplicate_of,
                         "indexed": False},
                "$setOnInsert": {"firstSeenAt": now},
            }
            if description:
                # Never overwrite an AI-enriched description with an empty one.
                update["$set"]["description"] = description
                update["$set"]["descriptionSource"] = "ats"
            else:
                update["$setOnInsert"]["description"] = ""
                update["$setOnInsert"]["descriptionSource"] = None
            ops.append(UpdateOne({"_id": _id}, update, upsert=True))
        self.jobs.bulk_write(ops, ordered=False)
        return len(ops)

    # --- search index ----------------------------------------------------

    def index_pending(self, limit: int = 5000) -> int:
        """Push documents flagged ``indexed: False`` to Typesense."""
        if not self._typesense_ready and not self.connect_typesense():
            return 0
        pushed = 0
        while pushed < limit:
            batch = list(self.jobs.find({"indexed": False}).limit(INDEX_BATCH))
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
                ok_ids = set(deletes)
                if upserts:
                    results = collection.documents.import_(upserts, {"action": "upsert"})
                    for doc, res in zip(upserts, results, strict=False):
                        if res.get("success"):
                            ok_ids.add(doc["id"])
                        else:
                            print(f"[store] index error {doc['id']}: {res.get('error')}", flush=True)
                            ok_ids.add(doc["id"])  # do not retry malformed docs forever
                for _id in deletes:
                    try:
                        collection.documents[_id].delete()
                    except Exception:  # noqa: BLE001 - not present is fine
                        pass
            except Exception as exc:  # noqa: BLE001
                print(f"[store] Typesense import failed: {type(exc).__name__}: {str(exc)[:120]}", flush=True)
                self._typesense_ready = False
                return pushed
            self.jobs.update_many({"_id": {"$in": list(ok_ids)}}, {"$set": {"indexed": True}})
            pushed += len(batch)
        return pushed

    # --- health ----------------------------------------------------------

    def start_run(self, boards: int) -> object:
        return self.runs.insert_one({
            "startedAt": datetime.now(UTC), "finishedAt": None, "status": "running",
            "boards": boards, "boardsChecked": 0, "jobsUpserted": 0, "errors": 0, "errorSamples": [],
        }).inserted_id

    def update_run(self, run_id, **fields) -> None:
        try:
            self.runs.update_one({"_id": run_id}, {"$set": fields})
        except PyMongoError as exc:
            print(f"[store] run update failed: {exc}", flush=True)

    # --- board health ----------------------------------------------------

    @staticmethod
    def board_key(board) -> str:
        return f"{platform_key(board[0])}|{board[2].lower()}"

    def board_failures(self) -> dict[str, dict]:
        """Boards with recorded dead-board failures (small: only failing boards are stored)."""
        return {d["_id"]: d for d in self.boards.find({}, {"failures": 1, "skipUntil": 1})}

    def record_board(self, board, dead_error: str | None, known: dict[str, dict]) -> None:
        """Back off boards that repeatedly 404 / return non-JSON; clear on success."""
        key = self.board_key(board)
        if dead_error:
            failures = known.get(key, {}).get("failures", 0) + 1
            skip_until = datetime.now(UTC) + timedelta(days=DEAD_BOARD_SKIP_DAYS) if failures >= 2 else None
            self.boards.update_one({"_id": key}, {"$set": {"failures": failures, "skipUntil": skip_until,
                                                         "lastError": dead_error[:200]}}, upsert=True)
        elif key in known:
            self.boards.delete_one({"_id": key})

    def get_state(self, key: str):
        doc = self.state.find_one({"_id": key})
        return doc.get("value") if doc else None

    def set_state(self, key: str, value) -> None:
        self.state.update_one({"_id": key}, {"$set": {"value": value}}, upsert=True)
