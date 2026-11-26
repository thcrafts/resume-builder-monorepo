"""Real company display names.

Public board directories often only know a slug (``3y-health``). Resolution
order, cheapest and most reliable first:

1. a name in the ATS response itself (Workable, SmartRecruiters, Recruitee,
   Breezy, Rippling, Greenhouse board meta) — captured by the adapters;
2. schema.org ``hiringOrganization.name`` from one job page of the board;
3. the directory name when it is not slug-like;
4. ``prettify_slug`` as a last resort (retried after 30 days).

Results are cached in Mongo (``company_names``) so each board is resolved once.
"""

from __future__ import annotations

import html
import json
import re
import threading
from datetime import datetime, timedelta

from .compat import UTC

FINAL_SOURCES = {"ats", "jsonld", "directory"}
HEURISTIC_RETRY = timedelta(days=30)

_SLUG_LIKE = re.compile(r"^[a-z0-9]+(?:[-_.][a-z0-9]+)*$")
_NOISE = {"careers", "career", "jobs", "job", "hiring", "team", "talent", "recruiting", "ats", "apply", "join"}
_ACRONYMS = {"ai", "io", "hr", "it", "us", "uk", "eu", "api", "aws", "saas", "ml", "qa", "ux", "ui",
             "crm", "erp", "b2b", "b2c", "hq", "vr", "ar", "iot", "llm", "gpu", "nyc", "usa"}
_LEGAL = {"inc": "Inc.", "llc": "LLC", "ltd": "Ltd", "limited": "Ltd", "gmbh": "GmbH", "plc": "PLC",
          "co": "Co.", "corp": "Corp.", "bv": "B.V.", "sa": "S.A.", "ag": "AG", "pty": "Pty", "llp": "LLP"}
_VOWELS = set("aeiouy")


def is_slug_like(name: str) -> bool:
    return bool(name) and bool(_SLUG_LIKE.match(name))


def _token(word: str) -> str:
    if word in _LEGAL:
        return _LEGAL[word]
    if word in _ACRONYMS:
        return word.upper()
    if any(c.isdigit() for c in word) and any(c.isalpha() for c in word):
        # '3y' -> '3Y', '1password' -> '1Password', 'web3' -> 'Web3'
        if word[0].isdigit():
            i = next(k for k, c in enumerate(word) if c.isalpha())
            rest = word[i:]
            return word[:i] + (rest.upper() if len(rest) <= 2 else rest.capitalize())
        return word.capitalize()
    if 2 <= len(word) <= 3 and not (set(word) & _VOWELS):
        return word.upper()  # 'xyz', 'tcs'
    return word.capitalize()


def prettify_slug(slug: str) -> str:
    """'activate-group-limited' -> 'Activate Group Ltd'; '3y-health' -> '3Y Health'."""
    raw = (slug or "").strip()
    if not raw or raw.startswith("http"):
        return raw
    words = [w for w in re.split(r"[-_.\s]+", raw.lower()) if w]
    while len(words) > 1 and words[-1] in _NOISE:
        words.pop()
    return " ".join(_token(w) for w in words)


# --- JSON-LD ---------------------------------------------------------------

_LD_RE = re.compile(r"<script[^>]+type=[\"']application/ld\+json[\"'][^>]*>(.*?)</script>", re.I | re.S)


def _postings(node):
    if isinstance(node, list):
        for item in node:
            yield from _postings(item)
    elif isinstance(node, dict):
        kind = node.get("@type")
        if kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind):
            yield node
        yield from _postings(node.get("@graph"))


def hiring_org_from_html(page: str) -> str | None:
    """schema.org JobPosting.hiringOrganization.name, if the page has it."""
    for match in _LD_RE.finditer(page or ""):
        try:
            data = json.loads(match.group(1).strip())
        except ValueError:
            continue
        for posting in _postings(data):
            org = posting.get("hiringOrganization")
            name = org if isinstance(org, str) else (org or {}).get("name") if isinstance(org, dict) else None
            if isinstance(name, str) and name.strip():
                return html.unescape(name).strip()
    return None


# --- resolver --------------------------------------------------------------


class CompanyNames:
    """Thread-safe cache over the ``company_names`` Mongo collection."""

    def __init__(self, collection, fetch_html=None, fetch_json=None):
        self.collection = collection
        self.fetch_html = fetch_html
        self.fetch_json = fetch_json
        self._lock = threading.Lock()
        self._cache: dict[str, dict] = {}
        if collection is not None:
            for doc in collection.find({}, {"name": 1, "source": 1, "resolvedAt": 1}):
                self._cache[doc["_id"]] = doc

    @staticmethod
    def key(platform_key: str, slug: str) -> str:
        return f"{platform_key}|{slug.lower()}"

    def cached(self, platform_key: str, slug: str) -> dict | None:
        with self._lock:
            return self._cache.get(self.key(platform_key, slug))

    def _remember(self, key: str, name: str, source: str) -> str:
        doc = {"_id": key, "name": name, "source": source, "resolvedAt": datetime.now(UTC)}
        with self._lock:
            self._cache[key] = doc
        if self.collection is not None:
            self.collection.update_one({"_id": key}, {"$set": doc}, upsert=True)
        return name

    def _greenhouse_name(self, slug: str) -> str | None:
        if not self.fetch_json:
            return None
        try:
            data = self.fetch_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}")
            name = (data or {}).get("name")
            return name.strip() if isinstance(name, str) and name.strip() else None
        except Exception:  # noqa: BLE001 - best effort
            return None

    def _jsonld_name(self, url: str | None) -> str | None:
        if not url or not self.fetch_html:
            return None
        try:
            return hiring_org_from_html(self.fetch_html(url))
        except Exception:  # noqa: BLE001 - best effort
            return None

    def resolve(self, platform_key: str, slug: str, directory_name: str = "",
                ats_name: str | None = None, sample_url: str | None = None,
                allow_network: bool = True) -> tuple[str, str]:
        """Return (display name, source). Network lookups only happen when a
        board has matching jobs (``allow_network``) and no final name is cached."""
        key = self.key(platform_key, slug)
        cached = self.cached(platform_key, slug)
        now = datetime.now(UTC)
        if cached and (cached.get("source") in FINAL_SOURCES or
                       (cached.get("resolvedAt") and now - cached["resolvedAt"] < HEURISTIC_RETRY)):
            # An ATS name always wins over a weaker cached one.
            if ats_name and cached.get("source") not in ("ats", "jsonld"):
                return self._remember(key, ats_name.strip(), "ats"), "ats"
            return cached["name"], cached.get("source", "heuristic")

        if ats_name and ats_name.strip() and not is_slug_like(ats_name.strip()):
            return self._remember(key, ats_name.strip(), "ats"), "ats"
        directory = (directory_name or "").strip()
        if directory and not is_slug_like(directory) and not directory.startswith("http"):
            return self._remember(key, directory, "directory"), "directory"
        if allow_network:
            name = self._greenhouse_name(slug) if platform_key == "greenhouse" else None
            if name:
                return self._remember(key, name, "ats"), "ats"
            name = self._jsonld_name(sample_url)
            if name:
                return self._remember(key, name, "jsonld"), "jsonld"
        base = directory if directory and not directory.startswith("http") else slug
        if base.startswith("http"):  # Workday boards are URLs: use the tenant
            base = re.sub(r"^https?://([^.]+)\..*$", r"\1", base)
        return self._remember(key, prettify_slug(base), "heuristic"), "heuristic"
