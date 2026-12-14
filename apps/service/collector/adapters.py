"""Public ATS adapters.

Each adapter fetches one company board and returns normalized job records:

    platform, company, title, regions, location, url, board_slug, job_id,
    posted_at (UTC datetime), date_only, date_source, description (plain text),
    salary, employment_type

Filtering (role, remote, publication window) happens in ``make_record`` so
every source applies identical rules.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

from . import net
from .compat import UTC
from .config import Settings
from .filters import (
    REMOTE_RE,
    clean_url,
    html_to_text,
    in_window,
    parse_posting_date,
    plain,
    regions,
    remote_ok,
    role_ok,
)

SUPPORTED = {
    "greenhouse", "ashby", "workable", "smartrecruiters", "recruitee",
    "breezy", "breezyhr", "workday", "bamboohr", "rippling", "lever",
}
DETAIL_ERRORS = (ValueError, HTTPError, URLError, TimeoutError)


def _get_json(url, payload=None):
    # Indirection so tests can patch ``adapters._get_json``.
    return net.get_json(url, payload=payload)


def text_location(location) -> str:
    if isinstance(location, str):
        return location
    if isinstance(location, list):
        return " | ".join(text_location(x) for x in location)
    if isinstance(location, dict):
        parts = [location.get(k) for k in ("name", "city", "region", "state", "country", "countryName")]
        country = location.get("country")
        if isinstance(country, dict):
            parts[-1] = country.get("name") or country.get("code")
        return ", ".join(str(x) for x in parts if isinstance(x, (str, int)) and x)
    return ""


@dataclass
class ScanContext:
    """Per-board scan state. Proxies Settings attributes (roles, since, ...)
    so adapters and filters can take it wherever they take Settings.

    - ``known``: externalId / canonical URL -> stored job _id. Known jobs skip
      their (expensive) detail call; they are only marked as seen.
    - ``rejected``: ids/URLs whose detail was already fetched and failed the
      filters (old, hybrid, ...). Postings do not change date, so skip them.
    """

    settings: Settings
    known: dict[str, str] = field(default_factory=dict)
    rejected: set[str] = field(default_factory=set)
    seen_known: set[str] = field(default_factory=set)
    new_rejected: set[str] = field(default_factory=set)
    ats_name: str | None = None
    sample_url: str | None = None
    details_skipped: int = 0
    incomplete: dict[str, str] = field(default_factory=dict)

    def __getattr__(self, name):
        return getattr(self.settings, name)

    def known_id(self, *keys) -> str | None:
        """Return the stored _id when any key (id or url) is known; mark it seen."""
        for key in keys:
            if key is None or key == "":
                continue
            k = str(key)
            hit = self.known.get(k) or self.known.get(k.strip().lower().rstrip("/"))
            if hit:
                self.seen_known.add(hit)
                self.details_skipped += 1
                return hit
        return None

    def skip_detail(self, *keys) -> bool:
        """True when the detail call can be skipped (already stored or rejected)."""
        if self.known_id(*keys):
            return True
        for key in keys:
            if key is not None and key != "" and str(key) in self.rejected:
                self.details_skipped += 1
                return True
        return False

    def reject(self, key) -> None:
        if key is not None and key != "":
            self.new_rejected.add(str(key))

    def record_failure(self, key, error) -> None:
        # A confirmed missing detail was removed between list and detail calls.
        if isinstance(error, HTTPError) and error.code in (404, 410):
            return
        self.incomplete[str(key)] = str(error)[:120]

    def note_ats_name(self, name) -> None:
        if isinstance(name, str) and name.strip() and not self.ats_name:
            self.ats_name = name.strip()


def as_context(settings) -> ScanContext:
    return settings if isinstance(settings, ScanContext) else ScanContext(settings=settings)


def make_record(settings: Settings, platform: str, company: str, slug: str, job: dict) -> dict | None:
    """Apply shared filters; return a normalized record or None.

    ``job`` keys: title, location, other_locations, description (HTML or text),
    workplace, remote, date, date_source, url, id, salary, employment_type.
    """
    title = str(job.get("title") or "").strip()
    if not title or not role_ok(title, settings):
        return None
    location = str(job.get("location") or "")
    raw_description = job.get("description") or ""
    flat = plain(raw_description)
    workplace = job.get("workplace")
    # Explicit hybrid/on-site metadata overrides a separate is_remote flag.
    arrangement = workplace if str(workplace or "").strip() else (True if job.get("remote") is True else None)
    if not remote_ok(title, location, flat, structured=arrangement, settings=settings):
        return None
    parsed = parse_posting_date(job.get("date"))
    if not parsed:
        if not settings.allow_undated:
            return None
        posted_at, precision = None, "none"
    else:
        posted_at, precision = parsed
        if not in_window(posted_at, precision, settings):
            return None
        now = datetime.now(UTC)
        if posted_at > now:  # some boards pre-date postings into the future
            posted_at = now
    url = clean_url(str(job.get("url") or ""))
    if isinstance(settings, ScanContext) and url and not settings.sample_url:
        settings.sample_url = url
    return {
        "platform": platform,
        # Display name is resolved per board by the runner (company_names.py).
        "company": str(company or slug).strip(),
        "title": title,
        "regions": regions([location, str(job.get("other_locations") or "")], flat),
        "location": location,
        "url": url,
        "board_slug": slug,
        "job_id": str(job.get("id") or url),
        "posted_at": posted_at,
        "date_only": precision == "date",
        "date_source": str(job.get("date_source") or "unknown"),
        "description": html_to_text(raw_description),
        "salary": (str(job.get("salary")).strip() or None) if job.get("salary") else None,
        "employment_type": (str(job.get("employment_type")).strip() or None) if job.get("employment_type") else None,
    }


def _keep(rows: list, record: dict | None) -> None:
    if record:
        rows.append(record)


# --- Greenhouse ------------------------------------------------------------


def jobs_greenhouse(settings, company, slug):
    """List endpoint lacks a reliable ``first_published``; read detail for candidates only."""
    base = f"https://boards-api.greenhouse.io/v1/boards/{quote(slug)}/jobs"
    settings = as_context(settings)
    listings = _get_json(base + "?content=true")["jobs"]
    if not isinstance(listings, list):
        raise ValueError("invalid Greenhouse listings")
    rows = []
    for listing in listings:
        title = listing.get("title") or ""
        location = (listing.get("location") or {}).get("name", "")
        if not role_ok(title, settings) or not remote_ok(
            title, location, plain(listing.get("content", "")), settings=settings
        ):
            continue
        jid = listing.get("id")
        if not jid or settings.skip_detail(jid, listing.get("absolute_url")):
            continue
        try:
            detail = _get_json(base + f"/{quote(str(jid))}?content=true")
        except DETAIL_ERRORS as exc:
            settings.record_failure(jid, exc)
            continue
        record = make_record(settings, "Greenhouse", company, slug, dict(
            title=detail.get("title"),
            location=(detail.get("location") or {}).get("name", ""),
            description=detail.get("content", ""),
            date=detail.get("first_published"), date_source="first_published",
            url=detail.get("absolute_url", ""), id=detail.get("id"),
        ))
        if record:
            rows.append(record)
        else:
            settings.reject(jid)
    return rows


# --- Ashby -----------------------------------------------------------------


def jobs_ashby(settings, company, slug):
    data = _get_json(f"https://api.ashbyhq.com/posting-api/job-board/{quote(slug)}?includeCompensation=true")
    rows = []
    for job in data.get("jobs", []):
        if job.get("isListed") is False:
            continue
        locations = [job.get("location", "")]
        locations += [x.get("location", "") for x in job.get("secondaryLocations", [])]
        locations.append(((job.get("address") or {}).get("postalAddress") or {}).get("addressCountry", ""))
        for secondary in job.get("secondaryLocations", []):
            locations.append((secondary.get("address") or {}).get("addressCountry", ""))
        comp = job.get("compensation") or {}
        url = job.get("jobUrl", "")
        # Ashby's isRemote=true can include HYBRID; workplaceType must be Remote.
        _keep(rows, make_record(settings, "Ashby", company, slug, dict(
            title=job.get("title"),
            location=job.get("location", ""),
            other_locations=" | ".join(x for x in locations[1:] if x),
            description=job.get("descriptionHtml") or job.get("descriptionPlain", ""),
            workplace=job.get("workplaceType") or "",
            date=job.get("publishedAt"), date_source="publishedAt",
            url=url, id=url.split("?")[0].rstrip("/").split("/")[-1],
            salary=comp.get("compensationTierSummary") or comp.get("scrapeableCompensationSalarySummary"),
            employment_type=job.get("employmentType"),
        )))
    return rows


# --- Workable --------------------------------------------------------------


def jobs_workable(settings, company, slug):
    settings = as_context(settings)
    data = _get_json(f"https://apply.workable.com/api/v1/widget/accounts/{quote(slug)}?details=true")
    settings.note_ats_name(data.get("name"))
    rows = []
    for j in data.get("jobs", []):
        location = text_location(j.get("locations") or []) or text_location(
            {k: j.get(k) for k in ("city", "state", "country")}
        )
        _keep(rows, make_record(settings, "Workable", company, slug, dict(
            title=j.get("title"), location=location, description=j.get("description"),
            workplace=j.get("workplace_type"), remote=j.get("telecommuting") is True,
            date=j.get("published_on"), date_source="published_on",
            url=j.get("url") or j.get("application_url"),
            id=j.get("shortcode") or j.get("code"),
            employment_type=j.get("employment_type"),
        )))
    return rows


def jobs_workable_global(settings):
    """Official Workable global XML feed (140+MB); stream it, never load into RAM."""
    feed_url = "https://www.workable.com/boards/workable.xml"
    rows, visited = [], 0
    req = Request(feed_url, headers={"User-Agent": net.USER_AGENT, "Accept": "application/xml,text/xml"})
    with closing(urlopen(req, timeout=240, context=net.SSL_CONTEXT)) as stream:
        context = ET.iterparse(stream, events=("start", "end"))
        _, root = next(context)
        for event, elem in context:
            if event != "end" or elem.tag.rsplit("}", 1)[-1].lower() != "job":
                continue
            visited += 1
            fields = {x.tag.rsplit("}", 1)[-1].lower(): (x.text or "").strip() for x in elem}
            title = fields.get("title", "")
            if role_ok(title, settings):
                location = ", ".join(x for x in (fields.get("city"), fields.get("state"), fields.get("country")) if x)
                date_raw = fields.get("date") or ""
                try:
                    dt = parsedate_to_datetime(date_raw)
                    date_raw = dt.isoformat() if dt.tzinfo else ""
                except (ValueError, TypeError, IndexError):
                    date_raw = ""
                _keep(rows, make_record(settings, "Workable", fields.get("company") or "Unknown company",
                                        "workable_global_feed", dict(
                    title=title, location=location, description=fields.get("description", ""),
                    remote=fields.get("remote", "").lower() == "true",
                    date=date_raw, date_source="workable.xml date",
                    url=fields.get("url", ""), id=fields.get("referencenumber") or fields.get("url", ""),
                    employment_type=fields.get("jobtype"),
                )))
            root.clear()
    print(f"Workable global feed: parsed {visited:,} listings; {len(rows):,} matches", flush=True)
    return rows


# --- SmartRecruiters -------------------------------------------------------


def _smartrecruiters_description(slug, jid) -> str:
    try:
        detail = _get_json(f"https://api.smartrecruiters.com/v1/companies/{quote(slug)}/postings/{quote(str(jid))}")
    except DETAIL_ERRORS:
        return ""
    sections = ((detail or {}).get("jobAd") or {}).get("sections") or {}
    parts = []
    for key in ("jobDescription", "qualifications", "additionalInformation", "companyDescription"):
        section = sections.get(key) or {}
        if section.get("text"):
            parts.append(f"<h3>{section.get('title') or ''}</h3>{section['text']}")
    return "".join(parts)


def jobs_smartrecruiters(settings, company, slug):
    settings = as_context(settings)
    rows, offset = [], 0
    for _ in range(100):  # 10,000 postings cap per board
        try:
            data = _get_json(f"https://api.smartrecruiters.com/v1/companies/{quote(slug)}/postings?limit=100&offset={offset}")
            jobs = data["content"]
            total = data["totalFound"]
            if not isinstance(jobs, list) or not isinstance(total, int):
                raise ValueError("invalid listing response")
            if not jobs and offset < total:
                raise ValueError("listing ended before the advertised total")
        except (ValueError, KeyError, TypeError, HTTPError, URLError, TimeoutError) as exc:
            if offset == 0:
                raise
            settings.record_failure(f"page:{offset}", exc)
            break
        for j in jobs:
            settings.note_ats_name((j.get("company") or {}).get("name"))
            loc = j.get("location") or {}
            remote = loc.get("remote") is True or str(loc.get("locationType") or "").upper() == "REMOTE"
            job = dict(
                title=j.get("name"), location=text_location(loc), remote=remote,
                workplace="hybrid" if loc.get("hybrid") else "remote" if remote else "",
                description="", date=j.get("releasedDate"), date_source="releasedDate",
                url=f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}", id=j.get("id"),
                employment_type=(j.get("typeOfEmployment") or {}).get("label"),
            )
            record = make_record(settings, "SmartRecruiters", company, slug, job)
            if record and settings.known_id(j.get("id"), job["url"]):
                continue  # already stored: no detail call, just mark seen
            if record:
                # The list has no description: fetch detail only for matches.
                job["description"] = _smartrecruiters_description(slug, j.get("id"))
                record = make_record(settings, "SmartRecruiters", company, slug, job) or record
                rows.append(record)
        offset += len(jobs)
        if not jobs or offset >= total:
            break
    else:
        settings.record_failure(f"page:{offset}", "pagination limit reached")
    return rows


# --- Recruitee / Breezy / BambooHR -----------------------------------------


def jobs_recruitee(settings, company, slug):
    settings = as_context(settings)
    data = _get_json(f"https://{slug}.recruitee.com/api/offers/")
    rows = []
    for j in data.get("offers", []):
        settings.note_ats_name(j.get("company_name"))
        loc = text_location(j.get("locations") or []) or text_location({k: j.get(k) for k in ("city", "country")})
        remote = j.get("remote") is True
        salary = j.get("salary") or {}
        salary_text = None
        if isinstance(salary, dict) and (salary.get("min") or salary.get("max")):
            salary_text = f"{salary.get('min') or ''}-{salary.get('max') or ''} {salary.get('currency') or ''} {salary.get('period') or ''}".strip()
        _keep(rows, make_record(settings, "Recruitee", company, slug, dict(
            title=j.get("title"), location=loc, remote=remote,
            workplace="hybrid" if j.get("hybrid") is True else "remote" if remote else "",
            description=(j.get("description") or "") + "\n" + (j.get("requirements") or ""),
            date=j.get("published_at"), date_source="published_at",
            url=j.get("careers_url") or j.get("careers_apply_url"),
            id=j.get("id") or j.get("guid"),
            salary=salary_text, employment_type=j.get("employment_type_code"),
        )))
    return rows


def jobs_breezy(settings, company, slug):
    """Breezy's JSON feed has no description; the backend fills it on demand."""
    data = _get_json(f"https://{slug}.breezy.hr/json")
    settings = as_context(settings)
    jobs = data if isinstance(data, list) else data.get("jobs", [])
    rows = []
    for j in jobs:
        company_info = j.get("company")
        settings.note_ats_name(company_info.get("name") if isinstance(company_info, dict) else None)
        loc = j.get("location") or {}
        remote = isinstance(loc, dict) and loc.get("is_remote") is True
        _keep(rows, make_record(settings, "Breezy HR", company, slug, dict(
            title=j.get("name") or j.get("title"), location=text_location(loc),
            other_locations=text_location(j.get("locations") or []), remote=remote,
            date=j.get("published_date"), date_source="published_date",
            url=j.get("url"), id=j.get("id") or j.get("friendly_id"),
            employment_type=(j.get("type") or {}).get("name") if isinstance(j.get("type"), dict) else None,
            salary=j.get("salary") if isinstance(j.get("salary"), str) else None,
        )))
    return rows


def jobs_bamboohr(settings, company, slug):
    settings = as_context(settings)
    data = _get_json(f"https://{slug}.bamboohr.com/careers/list")
    jobs = data["result"]
    if isinstance(jobs, dict):
        jobs = jobs["jobs"]
    if not isinstance(jobs, list):
        raise ValueError("invalid BambooHR listings")
    rows = []
    for j in jobs:
        title = j.get("jobOpeningName") or j.get("title")
        jid = j.get("id")
        if not title or jid is None or not role_ok(title, settings):
            continue
        if settings.skip_detail(jid, f"https://{slug}.bamboohr.com/careers/{jid}"):
            continue
        location = text_location(j.get("location") or j.get("atsLocation"))
        try:
            detail = _get_json(f"https://{slug}.bamboohr.com/careers/{quote(str(jid))}/detail")
        except DETAIL_ERRORS as exc:
            settings.record_failure(jid, exc)
            continue
        d = detail.get("result") or {}
        if "jobOpening" in d:
            d = d["jobOpening"]
        remote = j.get("isRemote") is True or d.get("isRemote") is True or bool(REMOTE_RE.search(f"{title} {location}"))
        record = make_record(settings, "BambooHR", company, slug, dict(
            title=title, location=location or text_location(d.get("location")),
            description=d.get("description") or "", remote=remote,
            date=d.get("datePosted"), date_source="datePosted",
            url=f"https://{slug}.bamboohr.com/careers/{jid}", id=jid,
            employment_type=d.get("employmentStatusLabel"),
            salary=d.get("compensation") if isinstance(d.get("compensation"), str) else None,
        ))
        if record:
            rows.append(record)
        else:
            settings.reject(jid)
    return rows


# --- Workday ---------------------------------------------------------------


def workday_endpoint(slug):
    """Full board URL is required; tenant comes from the hostname, never guessed."""
    u = urlparse(slug)
    if u.scheme != "https" or not (u.hostname or "").endswith((".myworkdayjobs.com", ".myworkdaysite.com")):
        raise ValueError("Workday board_slug must be full https://tenant.wdN.myworkdayjobs.com/SITE URL")
    parts = [p for p in u.path.split("/") if p]
    if not parts:
        raise ValueError("Workday URL missing site")
    tenant = u.hostname.split(".")[0]
    site = parts[0]
    return f"https://{u.hostname}/wday/cxs/{quote(tenant)}/{quote(site)}", site


def jobs_workday(settings, company, slug):
    settings = as_context(settings)
    base, site = workday_endpoint(slug)
    public_base = base.split("/wday/cxs/")[0]
    rows, offset = [], 0
    for _ in range(200):  # max 4000 postings per board
        try:
            data = _get_json(base + "/jobs", payload={"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""})
            jobs = data["jobPostings"]
            total = data["total"]
            if not isinstance(jobs, list) or not isinstance(total, int):
                raise ValueError("invalid listing response")
            if not jobs and offset < total:
                raise ValueError("listing ended before the advertised total")
        except (ValueError, KeyError, TypeError, HTTPError, URLError, TimeoutError) as exc:
            if offset == 0:
                raise
            settings.record_failure(f"page:{offset}", exc)
            break
        for j in jobs:
            title = j.get("title") or ""
            path = j.get("externalPath") or ""
            if not role_ok(title, settings) or not path.startswith("/"):
                continue
            url = f"{public_base}/{site}{path}"
            if settings.skip_detail(url, path):
                continue
            try:
                detail = _get_json(base + path)
            except DETAIL_ERRORS as exc:
                settings.record_failure(path, exc)
                continue
            info = detail.get("jobPostingInfo") or {}
            # postedOn is relative ("Posted 3 days ago"); never turn it into a date.
            posted = info.get("startDate") or info.get("postedDate")
            if not posted:
                settings.reject(path)
                continue
            location = " | ".join(filter(None, [
                text_location(j.get("locationsText")),
                text_location(info.get("location")),
                text_location(info.get("additionalLocations") or []),
            ]))
            record = make_record(settings, "Workday", company, slug, dict(
                title=title, location=location, description=info.get("jobDescription") or "",
                workplace=str(info.get("workplaceType") or ""),
                date=posted, date_source="jobPostingInfo.startDate",
                url=url,
                id=info.get("jobReqId") or path, employment_type=info.get("timeType"),
            ))
            if record:
                rows.append(record)
            else:
                settings.reject(path)
        offset += len(jobs)
        if not jobs or offset >= total:
            break
    else:
        settings.record_failure(f"page:{offset}", "pagination limit reached")
    return rows


# --- Lever -----------------------------------------------------------------

LEVER_APIS = ("https://api.lever.co/v0/postings", "https://api.eu.lever.co/v0/postings")


def _lever_description(j) -> str:
    parts = [j.get("description") or j.get("descriptionPlain") or ""]
    for block in j.get("lists") or []:
        parts.append(f"<h3>{block.get('text') or ''}</h3><ul>{block.get('content') or ''}</ul>")
    parts.append(j.get("additional") or j.get("additionalPlain") or "")
    return "".join(parts)


def _lever_salary(j):
    r = j.get("salaryRange") or {}
    if not (r.get("min") or r.get("max")):
        return None
    interval = str(r.get("interval") or "").replace("-", " ")
    return f"{r.get('currency') or ''} {r.get('min') or ''}-{r.get('max') or ''} {interval}".strip()


def jobs_lever(settings, company, slug):
    """``createdAt`` can precede publication: jobs may be missed, never mis-dated as new."""
    jobs = None
    for api in LEVER_APIS:
        try:
            jobs = _get_json(f"{api}/{quote(slug)}?mode=json")
            break
        except HTTPError as exc:
            if exc.code != 404 or api == LEVER_APIS[-1]:
                raise
    rows = []
    for j in jobs if isinstance(jobs, list) else []:
        cats = j.get("categories") or {}
        locations = cats.get("allLocations") or [cats.get("location") or ""]
        created = j.get("createdAt")
        try:
            date = datetime.fromtimestamp(int(created) / 1000, tz=UTC).isoformat() if created else ""
        except (TypeError, ValueError, OverflowError, OSError):
            date = ""
        workplace = str(j.get("workplaceType") or "").lower()
        _keep(rows, make_record(settings, "Lever", company, slug, dict(
            title=j.get("text"), location=" | ".join(text_location(x) for x in locations if x),
            other_locations=j.get("country") or "",
            description=_lever_description(j),
            workplace="" if workplace in ("", "unspecified") else workplace,
            date=date, date_source="createdAt",
            url=j.get("hostedUrl") or j.get("applyUrl"), id=j.get("id"),
            salary=_lever_salary(j), employment_type=cats.get("commitment"),
        )))
    return rows


# --- Rippling --------------------------------------------------------------

RIPPLING_API = "https://api.rippling.com/platform/api/ats/v1/board"


def jobs_rippling(settings, company, slug):
    """List rows are per-location without dates; group by uuid, read detail for matches."""
    settings = as_context(settings)
    base = f"{RIPPLING_API}/{quote(slug)}/jobs"
    listings = _get_json(base)
    if not isinstance(listings, list):
        listings = listings["jobs"]
    if not isinstance(listings, list):
        raise ValueError("invalid Rippling listings")
    seen, rows = set(), []
    for listing in listings:
        jid = listing.get("uuid")
        if not jid or jid in seen or not role_ok(listing.get("name") or "", settings):
            continue
        seen.add(jid)
        if settings.skip_detail(jid, listing.get("url")):
            continue
        try:
            detail = _get_json(f"{base}/{quote(str(jid))}")
        except DETAIL_ERRORS as exc:
            settings.record_failure(jid, exc)
            continue
        desc = detail.get("description") or {}
        if isinstance(desc, dict):
            # Role text first: remote_ok only reads the opening of the description.
            desc = " ".join(str(desc.get(k) or "") for k in ("role", "company"))
        locations = detail.get("workLocations") or [(listing.get("workLocation") or {}).get("label", "")]
        settings.note_ats_name(detail.get("companyName"))
        record = make_record(settings, "Rippling", company, slug, dict(
            title=detail.get("name") or listing.get("name"),
            location=" | ".join(text_location(x) for x in locations if x),
            description=desc, date=detail.get("createdOn"), date_source="createdOn",
            url=detail.get("url") or listing.get("url") or f"https://ats.rippling.com/{slug}/jobs/{jid}",
            id=jid, employment_type=(detail.get("employmentType") or {}).get("label")
            if isinstance(detail.get("employmentType"), dict) else detail.get("employmentType"),
        ))
        if record:
            rows.append(record)
        else:
            settings.reject(jid)
    return rows


ADAPTERS = {
    "greenhouse": jobs_greenhouse,
    "ashby": jobs_ashby,
    "workable": jobs_workable,
    "smartrecruiters": jobs_smartrecruiters,
    "recruitee": jobs_recruitee,
    "breezy": jobs_breezy,
    "breezyhr": jobs_breezy,
    "workday": jobs_workday,
    "bamboohr": jobs_bamboohr,
    "rippling": jobs_rippling,
    "lever": jobs_lever,
}


def process_board(settings: Settings, board):
    """Return (rows, error). One misbehaving board never aborts a cycle."""
    platform, company, slug = board
    try:
        ctx = as_context(settings)
        rows = ADAPTERS[platform](ctx, company, slug)
        if ctx.incomplete:
            sample = next(iter(ctx.incomplete.values()))
            return rows, f"{platform}/{slug}: {len(ctx.incomplete)} incomplete requests ({sample})"
        return rows, None
    except (ValueError, KeyError, TypeError, HTTPError, URLError, TimeoutError) as exc:
        return [], f"{platform}/{slug}: {str(exc)[:180]}"
    except Exception as exc:  # noqa: BLE001
        return [], f"{platform}/{slug}: unexpected {type(exc).__name__}: {str(exc)[:160]}"
