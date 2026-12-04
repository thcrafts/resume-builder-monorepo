"""Role, remote, region and date filters plus HTML-to-text helpers."""

from __future__ import annotations

import html
import re
from datetime import datetime, time
from email.utils import parsedate_to_datetime

from .compat import UTC
from .config import Settings

# --- URLs ------------------------------------------------------------------

# Parameters that only carry a time / cache-buster: removing them keeps the
# same posting from looking like a new URL. Identifying parameters such as
# Greenhouse's ?gh_jid= (one career page, job chosen by id) are always kept.
_TIME_KEYS = {"t", "ts", "_", "_t", "time", "timestamp", "date", "datetime", "cachebust",
              "cb", "nocache", "rnd", "v"}
_ID_LIKE_KEY = re.compile(r"(id|jid)$|^(job|req|posting|gh_|lever-)", re.I)
_ISO_VALUE = re.compile(r"^\d{4}-\d{2}-\d{2}([t ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(z|[+-]\d{2}:?\d{2})?)?$", re.I)
_EPOCH_WINDOW_SECONDS = 5 * 365 * 24 * 3600


def _is_time_value(value: str) -> bool:
    v = value.strip()
    if _ISO_VALUE.match(v):
        return True
    if v.isdigit() and len(v) in (10, 13):
        seconds = int(v) / (1000 if len(v) == 13 else 1)
        return abs(seconds - datetime.now(UTC).timestamp()) <= _EPOCH_WINDOW_SECONDS
    return False


def clean_url(url: str) -> str:
    """Drop time-valued query params (?t=1732612345, ?timestamp=..., ?_=...).

    Everything else is preserved exactly (order, encoding, fragment)."""
    raw = (url or "").strip()
    if "?" not in raw:
        return raw
    base, _, rest = raw.partition("?")
    query, hash_mark, fragment = rest.partition("#")
    kept = []
    for part in query.split("&"):
        if not part:
            continue
        key, _, value = part.partition("=")
        name = key.lower()
        if name in _TIME_KEYS:
            continue
        if not _ID_LIKE_KEY.search(name) and _is_time_value(value):
            continue
        kept.append(part)
    cleaned = base + ("?" + "&".join(kept) if kept else "")
    return cleaned + (hash_mark + fragment if hash_mark else "")

# --- Roles -----------------------------------------------------------------

ROLE_RE = re.compile(
    r"\b(software engineer|software developer|backend|back.end|front.end|full.stack|"
    r"platform engineer|devops|site reliability|\bsre\b|cloud engineer|"
    r"infrastructure engineer|security engineer|machine learning engineer|"
    r"\bml engineer\b|\bai engineer\b|data engineer|staff engineer|"
    r"principal engineer|engineering lead|technical lead|solutions engineer|"
    r"python developer|react developer|node\.?js developer)\b",
    re.I,
)
# Titles directly associated with building software or AI/ML systems,
# including AI training roles. Avoids generic engineering/sales titles.
SOFTWARE_AI_RE = re.compile(
    r"\b(?:software\s+(?:engineer|developer|architect|engineering|development|"
    r"engineering\s+manager)|"
    r"back[ -]?end|front[ -]?end|full[ -]?stack|fullstack|"
    r"(?:python|java|javascript|typescript|react|node\.?js|go|golang|ruby|rails|django|"
    r"spring boot|\.net|c#|c\+\+|rust|kotlin|swift|api|application|web|"
    r"mobile|ios|android)\s+(?:developer|engineer|architect)|"
    r"(?:platform|devops|site reliability|infrastructure|cloud|security|data|"
    r"systems|distributed systems|reliability)\s+(?:engineer|developer|architect)|"
    r"\bsre\b|devops|\bmlops\b|"
    r"(?:machine learning|deep learning|artificial intelligence|generative ai|genai|"
    r"\bai\b|\bml\b|\bllm\b|\bnlp\b|computer vision|"
    r"language model|foundation model|model training|reinforcement learning)"
    r"(?:[ /-]*(?:engineer|developer|scientist|researcher|research|architect|"
    r"trainer|evaluator|annotator|specialist|lead|manager|intern))?|"
    r"(?:research|applied)\s+(?:scientist|engineer)|"
    r"(?:prompt|ai product|ai solutions)\s+(?:engineer|developer|manager)|"
    r"(?:data|machine learning)\s+scientist|"
    r"(?:engineering|technical)\s+lead)\b",
    re.I,
)


def role_ok(title: str, settings: Settings) -> bool:
    if settings.roles == "all":
        return True
    pattern = SOFTWARE_AI_RE if settings.roles == "software-ai" else ROLE_RE
    return bool(pattern.search(title or ""))


# --- Remote ----------------------------------------------------------------

REMOTE_RE = re.compile(r"\b(remote|work from home|fully distributed|work anywhere)\b", re.I)
NON_REMOTE_RE = re.compile(r"\b(hybrid|on[- ]?site|in[- ]?office)\b", re.I)
LOCATION_LINE_NON_REMOTE_RE = re.compile(
    r"\b(?:location|work(?:place)? (?:type|model|arrangement)|working pattern)\s*[:\-]\s*[^.\n]{0,60}?"
    r"\b(?:hybrid|on[- ]?site|in[- ]?office)\b",
    re.I,
)
REMOTE_INTRO_RE = re.compile(
    r"\b(?:fully remote|100% remote|entirely remote|remote-only|"
    r"remote position|remote role|work from home|work from anywhere|"
    r"this position is remote|this role is remote)\b",
    re.I,
)


def remote_ok(title, location, description="", structured=None, settings: Settings | None = None) -> bool:
    if settings is not None and settings.workplace == "any":
        return True
    if str(structured or "").lower() in ("hybrid", "onsite", "on-site", "on_site"):
        return False
    if NON_REMOTE_RE.search(f"{title} {location}"):
        return False
    # A "Location: London / hybrid" line in the posting overrides a remote flag.
    if LOCATION_LINE_NON_REMOTE_RE.search((description or "")[:1500]):
        return False
    if structured is True or str(structured or "").strip().lower() in ("remote", "fully remote", "100% remote"):
        return True
    if REMOTE_RE.search(f"{title} {location}"):
        return True
    # A random "remote" mention in the benefits section is insufficient.
    return bool(REMOTE_INTRO_RE.search((description or "")[:1600]))


# --- Regions ---------------------------------------------------------------

# EMEA sorts before Europe so an EMEA-wide posting's badge reads "EMEA".
REGION_ORDER = ("Worldwide", "US", "UK", "EMEA", "Europe", "Americas", "LATAM", "APAC")

GLOBAL_LOC_RE = re.compile(
    r"\b(worldwide|world[- ]wide|"
    # "Anywhere in the US" is not worldwide.
    r"anywhere(?!\s+in\s+(?:the\s+)?(?:us\b|u\.s|usa|united|uk\b|canada|europe|eu\b|emea|"
    r"middle east|africa|latam|apac|north))|"
    r"global(?:ly)?(?: remote)?|remote[ -]+global|"
    r"international|all countries|any location|location independent)\b",
    re.I,
)
GLOBAL_DESC_RE = re.compile(
    r"\b(?:this (?:role|position|job) is (?:fully |100% )?remote[, ]+(?:worldwide|globally|anywhere)|"
    r"work (?:remotely )?from anywhere in the world|anywhere in the world|"
    r"we hire (?:remotely )?(?:worldwide|globally|from anywhere)|"
    r"open to (?:candidates|applicants) (?:worldwide|globally|from any country|anywhere)|"
    r"(?:fully |100% )?remote[, ]+worldwide|globally remote)\b",
    re.I,
)
US_RE = re.compile(
    r"\b(united states(?: of america)?|usa|u\.?s\.?a?\.?|"
    r"remote\s*[-(,/ ]\s*us\b|us\s*[-(,/ ]\s*remote\b|"
    r"new york|california|washington state|texas|florida|massachusetts|"
    r"seattle|san francisco|los angeles|chicago|boston|austin|denver|atlanta|"
    r"pittsburgh|portland,?\s*or\b)\b",
    re.I,
)
UK_RE = re.compile(
    r"\b(united kingdom|u\.?k\.?\b|great britain|england|scotland|"
    r"wales|northern ireland|\bGB\b|london|manchester|edinburgh|glasgow|"
    r"birmingham|bristol|leeds|cambridge|oxford|cardiff|belfast)\b",
    re.I,
)
EUROPE_RE = re.compile(
    r"\b(europe|european union|\beu\b|emea|cet|cest|germany|deutschland|france|spain|"
    r"italy|netherlands|holland|poland|portugal|ireland|sweden|norway|denmark|finland|"
    r"belgium|austria|switzerland|czech(?:ia| republic)?|romania|ukraine|greece|hungary|"
    r"estonia|latvia|lithuania|croatia|serbia|bulgaria|slovakia|slovenia|luxembourg|"
    r"berlin|paris|amsterdam|madrid|barcelona|lisbon|dublin|warsaw|krakow|stockholm|"
    r"munich|zurich|vienna|prague|copenhagen|oslo|helsinki|brussels)\b",
    re.I,
)
# EMEA: EMEA-wide wording (which EUROPE_RE also tags Europe: Europeans can
# apply) plus the Middle East and Africa. Europe-only locations stay Europe.
EMEA_RE = re.compile(
    r"\b(emea|(?-i:MENA)|middle[- ]east|africa|"
    r"united arab emirates|(?-i:UAE)|dubai|abu dhabi|sharjah|saudi arabia|(?-i:KSA)|riyadh|jeddah|"
    r"qatar|doha|bahrain|kuwait|oman|muscat|(?<!south )(?<!west )jordan|amman|beirut|"
    r"israel|tel[- ]aviv|jerusalem|haifa|herzliya|t[uü]rkiye|turkey|[iİ]stanbul|ankara|[iİ]zmir|"
    r"egypt|cairo|morocco|casablanca|rabat|tunisia|tunis|algeria|"
    r"nigeria|lagos(?!,?\s*portugal)|abuja|ghana|accra|kenya|nairobi|uganda|kampala|rwanda|kigali|"
    r"ethiopia|addis ababa|tanzania|senegal|dakar|cape town|johannesburg|pretoria|durban)\b",
    re.I,
)
EMEA_DESC_RE = re.compile(
    r"\b(remote\s+(?:within|from|in|across|based in)\s+(?:the\s+)?EMEA\b|EMEA[- ]based remote)\b",
    re.I,
)
AMERICAS_RE = re.compile(
    r"\b(canada|toronto|vancouver|montreal|ottawa|calgary|north america|americas)\b",
    re.I,
)
LATAM_RE = re.compile(
    r"\b(latam|latin america|south america|central america|brazil|brasil|mexico|"
    r"argentina|colombia|chile|peru|uruguay|costa rica|ecuador|"
    r"s[aã]o paulo|buenos aires|bogot[aá]|medell[ií]n|santiago)\b",
    re.I,
)
APAC_RE = re.compile(
    r"\b(apac|asia|asia[- ]pacific|india|singapore|australia|new zealand|japan|"
    r"philippines|indonesia|vietnam|malaysia|thailand|korea|taiwan|hong kong|"
    r"bangalore|bengaluru|hyderabad|pune|sydney|melbourne|tokyo|manila|jakarta)\b",
    re.I,
)
US_DESC_RE = re.compile(
    r"\b(remote\s+(?:within|from|in|across|based in)\s+(?:the\s+)?(?:United States|USA|US)\b|US[- ]based remote)\b",
    re.I,
)
UK_DESC_RE = re.compile(
    r"\b(remote\s+(?:within|from|in|across|based in)\s+(?:the\s+)?(?:United Kingdom|UK)\b|UK[- ]based remote)\b",
    re.I,
)


def regions(job_locations, description: str = "") -> list[str]:
    """Return region tags (hints, not a legal statement of eligibility).

    Explicit worldwide wording wins over everything else: a "Remote - Worldwide"
    posting that also lists a US office is still open worldwide.
    """
    locations = " | ".join(str(x) for x in job_locations if x)
    desc = (description or "")[:2000]
    if GLOBAL_LOC_RE.search(locations) or GLOBAL_DESC_RE.search(desc):
        return ["Worldwide"]
    found = set()
    if US_RE.search(locations) or US_DESC_RE.search(desc):
        found.add("US")
    if UK_RE.search(locations) or UK_DESC_RE.search(desc):
        found.add("UK")
    if EUROPE_RE.search(locations):
        found.add("Europe")
    if EMEA_RE.search(locations):
        found.add("EMEA")
    if EMEA_DESC_RE.search(desc):
        found.update(("EMEA", "Europe"))
    if AMERICAS_RE.search(locations):
        found.add("Americas")
    if LATAM_RE.search(locations):
        found.add("LATAM")
    if APAC_RE.search(locations):
        found.add("APAC")
    return order_regions(found)


def order_regions(found) -> list[str]:
    ordered = [r for r in REGION_ORDER if r in found]
    return ordered or ["Unspecified"]


# --- Dates -----------------------------------------------------------------


_FRACTION = re.compile(r"\.(\d+)(?=[+-]\d{2}:?\d{2}$|$)")
_TZ_NO_COLON = re.compile(r"([+-]\d{2})(\d{2})$")


def _iso_for_py310(txt: str) -> str:
    """Python 3.10's fromisoformat only accepts 3- or 6-digit fractions and
    +HH:MM offsets; normalize what ATS feeds send ('.9', '.1234567', '+0000')."""
    txt = _FRACTION.sub(lambda m: "." + (m.group(1) + "000000")[:6], txt)
    if "T" in txt:
        txt = _TZ_NO_COLON.sub(lambda m: f"{m.group(1)}:{m.group(2)}", txt)
    return txt


def parse_posting_date(value):
    """Return (UTC-aware datetime, precision) or None; never guess missing dates."""
    if not value:
        return None
    txt = str(value).strip()
    if txt.endswith(" UTC"):
        txt = txt[:-4].replace(" ", "T") + "+00:00"
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", txt):
        # Date-only values are pinned to 12:00 UTC so they land on the stated
        # calendar day in every timezone from UTC-12 to UTC+11.
        d = datetime.fromisoformat(txt).date()
        return datetime.combine(d, time(12, 0), tzinfo=UTC), "date"
    try:
        dt = datetime.fromisoformat(_iso_for_py310(txt.replace("Z", "+00:00")))
        if dt.tzinfo is None:
            return None  # naive datetimes are ambiguous; leave unknown
        return dt.astimezone(UTC), "timestamp"
    except ValueError:
        try:
            dt = parsedate_to_datetime(txt)
            return (dt.astimezone(UTC), "timestamp") if dt.tzinfo else None
        except (TypeError, ValueError, IndexError):
            return None


def in_window(dt: datetime, precision: str, settings: Settings) -> bool:
    if settings.since is None:
        return True
    if precision == "date":
        return dt.date() >= settings.since.date()
    return dt >= settings.since


# --- Text ------------------------------------------------------------------

# </li> is deliberately absent: the next <li> already starts a new line.
_BLOCK_END = re.compile(r"</(?:p|div|h[1-6]|ul|ol|tr|section|article|blockquote)\s*>", re.I)
_BR = re.compile(r"<br\s*/?>", re.I)
_LI = re.compile(r"<li[^>]*>", re.I)
_HEADING = re.compile(r"<h[1-6][^>]*>", re.I)
_TAG = re.compile(r"<[^>]+>")
_SCRIPT = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.I | re.S)


def plain(raw) -> str:
    """Single-line text used for regex filters."""
    return re.sub(r"\s+", " ", html.unescape(_TAG.sub(" ", html_unescape_markup(raw or "")))).strip()


def html_unescape_markup(raw: str) -> str:
    """Greenhouse returns entity-escaped HTML (&lt;p&gt;); unescape it once first."""
    if "&lt;" in raw and "<" not in raw:
        return html.unescape(raw)
    return raw


def html_to_text(raw, limit: int = 40_000) -> str:
    """Readable multi-line text for the job description shown in the builder."""
    if not raw:
        return ""
    text = html_unescape_markup(str(raw))
    text = _SCRIPT.sub(" ", text)
    text = _BR.sub("\n", text)
    text = _LI.sub("\n- ", text)
    text = _HEADING.sub("\n\n", text)
    text = _BLOCK_END.sub("\n", text)
    text = html.unescape(_TAG.sub(" ", text))
    lines = [re.sub(r"[ \t ]+", " ", line).strip() for line in text.splitlines()]
    out: list[str] = []
    for line in lines:
        if line == "-":
            continue
        if not line and (not out or not out[-1]):
            continue
        out.append(line)
    return "\n".join(out).strip()[:limit]
