"""Polite HTTP helpers: per-host throttle, transient retries, Retry-After support."""

from __future__ import annotations

import gzip
import http.client
import json
import ssl
import threading
import time
from collections import Counter, OrderedDict
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

USER_AGENT = "Rolefit-RemoteJobs/1.0 (public career feeds)"


def _ssl_context() -> ssl.SSLContext:
    # Windows/macOS Python often lacks intermediate CAs; certifi's bundle fixes
    # CERTIFICATE_VERIFY_FAILED on hosts like *.recruitee.com.
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:  # pragma: no cover
        return ssl.create_default_context()


SSL_CONTEXT = _ssl_context()
TRANSIENT = (429, 500, 502, 503, 504)
MAX_RETRY_AFTER = 30.0

_lock = threading.Lock()
_next_slot: dict[str, float] = {}
_host_interval = 0.1
_usage = Counter()
_cache: OrderedDict[str, tuple[str | None, str | None, bytes]] = OrderedDict()
CACHE_ENTRIES = 256
CACHE_BODY_BYTES = 256 * 1024


def network_usage() -> dict[str, int]:
    with _lock:
        return dict(_usage)


def transport_error(error: str) -> bool:
    return any(term in error.lower() for term in (
        "timed out", "timeout", "getaddrinfo", "name resolution", "name or service not known",
        "nodename nor servname", "network is unreachable", "network is down",
        "connection reset", "connection refused", "remote end closed", "incompleteread",
    ))


def online() -> bool:
    try:
        fetch("https://boards-api.greenhouse.io/v1/boards", retries=0, timeout=5, head=True)
    except HTTPError:
        return True  # An HTTP response confirms the connection works.
    except (URLError, TimeoutError, OSError):
        return False
    return True


def read_body(response) -> bytes:
    body = response.read()
    with _lock:
        _usage["bytes"] += len(body)
    return gzip.decompress(body) if response.headers.get("Content-Encoding") == "gzip" else body



def set_host_interval(ms: int) -> None:
    global _host_interval
    _host_interval = max(0.0, ms / 1000.0)


def _throttle(url: str) -> None:
    if _host_interval <= 0:
        return
    host = urlparse(url).hostname or ""
    with _lock:
        now = time.monotonic()
        slot = max(now, _next_slot.get(host, 0.0))
        _next_slot[host] = slot + _host_interval
    if slot > now:
        time.sleep(slot - now)


def _retry_after(exc: HTTPError, attempt: int) -> float:
    header = exc.headers.get("Retry-After") if exc.headers else None
    if header:
        try:
            return min(float(header), MAX_RETRY_AFTER)
        except ValueError:
            pass
    return min(2**attempt + 1, 5)


def fetch(url: str, retries: int = 2, payload=None, timeout: float = 18, *, conditional=False, head=False) -> str:
    """Fetch a public ATS JSON/text feed. Retry only transient errors."""
    for attempt in range(retries + 1):
        _throttle(url)
        try:
            headers = {
                "User-Agent": USER_AGENT,
                "Accept": "application/json,text/csv",
                "Content-Type": "application/json",
                "Accept-Encoding": "gzip",
            }
            with _lock:
                cached = _cache.get(url) if conditional and payload is None else None
                _usage["requests"] += 1
            if cached:
                etag, modified, _ = cached
                if etag:
                    headers["If-None-Match"] = etag
                if modified:
                    headers["If-Modified-Since"] = modified
            body = json.dumps(payload).encode() if payload is not None else None
            req = Request(url, headers=headers, data=body, method="HEAD" if head else "POST" if body else "GET")
            with urlopen(req, timeout=timeout, context=SSL_CONTEXT) as response:
                raw = read_body(response)
                text = raw.decode("utf-8-sig")
                etag = response.headers.get("ETag")
                modified = response.headers.get("Last-Modified")
                if conditional and payload is None:
                    with _lock:
                        _cache.pop(url, None)
                        if (etag or modified) and len(raw) <= CACHE_BODY_BYTES:
                            _cache[url] = (etag, modified, raw)
                            if len(_cache) > CACHE_ENTRIES:
                                _cache.popitem(last=False)
                return text
        except HTTPError as exc:
            if exc.code == 304 and cached:
                with _lock:
                    _usage["notModified"] += 1
                return cached[2].decode("utf-8-sig")
            if exc.code in TRANSIENT and attempt < retries:
                time.sleep(_retry_after(exc, attempt))
                continue
            raise
        except (URLError, TimeoutError):
            if attempt < retries:
                time.sleep(min(2**attempt + 1, 5))
                continue
            raise
        except (http.client.HTTPException, OSError) as exc:
            # Truncated bodies, dropped connections and similar socket errors.
            if attempt < retries:
                time.sleep(min(2**attempt + 1, 5))
                continue
            raise URLError(f"{type(exc).__name__}: {exc}") from exc
    raise URLError("unreachable")  # pragma: no cover


def get_json(url: str, payload=None):
    return json.loads(fetch(url, payload=payload, conditional=True))


def fetch_html(url: str, max_bytes: int = 2_000_000) -> str:
    """Public job page HTML (used once per board to read the company name)."""
    _throttle(url)
    req = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
    with _lock:
        _usage["requests"] += 1
    with urlopen(req, timeout=15, context=SSL_CONTEXT) as response:
        body = response.read(max_bytes)
    with _lock:
        _usage["bytes"] += len(body)
    return body.decode("utf-8", errors="replace")


def is_dead_board_error(error: str) -> bool:
    """Errors meaning the board no longer exists (vs. transient failures)."""
    return "HTTP Error 404:" in error or "HTTP Error 410:" in error
