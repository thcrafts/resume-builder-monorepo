"""Import the public Himalayas feed with source attribution and expiry."""
from datetime import datetime
from urllib.parse import urlencode, urlparse

from . import net
from .adapters import make_record
from .compat import UTC
from .filters import regions

API_URL = "https://himalayas.app/jobs/api"
MAX_PAGES = 10


def collect(settings, now: datetime, cursor: str | None = None) -> tuple[list[dict], str | None]:
    """Read one batch and return the continuation cursor, if more pages are due."""
    rows = []
    for _ in range(MAX_PAGES):
        query = {"limit": 20}
        if cursor:
            query["cursor"] = cursor
        page = net.get_json(f"{API_URL}?{urlencode(query)}")
        jobs = page["jobs"]
        if not isinstance(jobs, list):
            raise ValueError("invalid Himalayas jobs")
        for job in jobs:
            url = job.get("applicationLink") or ""
            source = urlparse(url)
            if source.scheme != "https" or source.hostname != "himalayas.app" or not job.get("guid"):
                continue
            try:
                posted = datetime.fromtimestamp(job["pubDate"], UTC)
                expires = datetime.fromtimestamp(job["expiryDate"], UTC)
            except (KeyError, ValueError, OSError, OverflowError, TypeError):
                continue
            if expires <= now:
                continue
            countries = job.get("locationRestrictions") or []
            zones = job.get("timezoneRestrictions") or []
            restricted_zones = zones if len(zones) < 24 else []
            country_text = ", ".join(countries)
            zone_text = ", ".join(f"UTC{offset:+g}" for offset in restricted_zones)
            location = " · ".join(filter(None, (country_text, zone_text))) or "Worldwide"
            record = make_record(settings, "Himalayas", job.get("companyName"), "himalayas", {
                "id": job["guid"],
                "title": job.get("title"),
                "url": url,
                "location": location,
                "remote": True,
                "description": job.get("description") or job.get("excerpt"),
                "date": posted.isoformat(),
                "date_source": "himalayas_updated_at",
                "employment_type": job.get("employmentType"),
            })
            if record:
                # Do not let worldwide wording in a description override feed restrictions.
                record["regions"] = regions([country_text], "") if countries or restricted_zones else ["Worldwide"]
                record["expires_at"] = expires
                rows.append(record)
        next_cursor = page.get("nextCursor")
        if not next_cursor:
            return rows, None
        if next_cursor == cursor:
            raise ValueError("Himalayas repeated its pagination cursor")
        cursor = next_cursor
        # The browse feed is newest first.
        if settings.since and jobs and all(
            isinstance(job.get("pubDate"), (int, float)) and job["pubDate"] < settings.since.timestamp()
            for job in jobs
        ):
            return rows, None
    return rows, cursor
