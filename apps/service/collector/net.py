"""Polite HTTP helpers: per-host throttle, transient retries, Retry-After support."""

from __future__ import annotations

import http.client
import json
import ssl
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

USER_AGENT = "ResumeBuilder-RemoteJobs/1.0 (public career feeds)"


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


def fetch(url: str, retries: int = 2, payload=None, timeout: float = 18) -> str:
    """Fetch a public ATS JSON/text feed. Retry only transient errors."""
    for attempt in range(retries + 1):
        _throttle(url)
        try:
            headers = {
                "User-Agent": USER_AGENT,
                "Accept": "application/json,text/csv",
                "Content-Type": "application/json",
            }
            body = json.dumps(payload).encode() if payload is not None else None
            req = Request(url, headers=headers, data=body, method="POST" if body else "GET")
            with urlopen(req, timeout=timeout, context=SSL_CONTEXT) as response:
                return response.read().decode("utf-8-sig")
        except HTTPError as exc:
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
    return json.loads(fetch(url, payload=payload))


def fetch_html(url: str, max_bytes: int = 2_000_000) -> str:
    """Public job page HTML (used once per board to read the company name)."""
    _throttle(url)
    req = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
    with urlopen(req, timeout=15, context=SSL_CONTEXT) as response:
        return response.read(max_bytes).decode("utf-8", errors="replace")


def is_dead_board_error(error: str) -> bool:
    """Errors meaning the board no longer exists (vs. transient failures)."""
    return bool(
        "HTTP Error 404" in error
        or "HTTP Error 410" in error
        or "HTTP Error 422" in error
        or "Expecting value" in error  # HTML/redirect page instead of JSON
        or "Name or service not known" in error
        or "getaddrinfo failed" in error
        or "nodename nor servname" in error
    )
