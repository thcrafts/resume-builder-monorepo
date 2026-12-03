"""Per-board polling schedule and catch-up windows.

No ATS offers a public "new job posted" push API (webhooks only reach the
board owner), so the collector polls — but adaptively: boards that recently
had matching jobs are re-checked often, quiet boards rarely, and every board
remembers how far it got so downtime is caught up without re-fetching.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

CATCH_UP_OVERLAP = timedelta(hours=6)
DEAD_BOARD_SKIP = timedelta(days=7)


@dataclass(frozen=True)
class Intervals:
    hot: timedelta = timedelta(minutes=30)
    warm: timedelta = timedelta(hours=4)
    cold: timedelta = timedelta(hours=12)
    max_catch_up: timedelta = timedelta(days=3)
    first_scan: timedelta = timedelta(days=3)


def board_window(now: datetime, last_succeeded_at: datetime | None,
                 newest_posted_at: datetime | None, iv: Intervals) -> datetime:
    """Publication lower bound for one board's scan.

    Anchored on the newest posting already collected (any board): everything
    posted after it is fetched. A board whose last successful scan is older
    than that anchor (it kept failing) catches up from its own scan time
    instead. An overlap covers postings that appear late with an earlier
    date, and the window never reaches more than `max_catch_up` (3 days)
    back. Nothing collected yet: the first window (3 days).
    """
    anchors = [t for t in (newest_posted_at, last_succeeded_at) if t]
    if not anchors:
        return now - iv.first_scan
    return max(min(anchors) - CATCH_UP_OVERLAP, now - iv.max_catch_up)


def next_due(now: datetime, *, ok: bool, dead: bool, failures: int,
             last_match_at: datetime | None, iv: Intervals) -> datetime:
    if not ok:
        if dead and failures >= 2:
            return now + DEAD_BOARD_SKIP
        # Transient errors: 1h, 2h, 4h (capped).
        return now + timedelta(hours=min(4, 2 ** max(0, failures - 1)))
    if last_match_at and now - last_match_at <= timedelta(days=7):
        return now + iv.hot
    if last_match_at and now - last_match_at <= timedelta(days=30):
        return now + iv.warm
    return now + (iv.cold if last_match_at is None or now - last_match_at > timedelta(days=30) else iv.warm)


def due_boards(boards, checkpoints: dict[str, dict], key_of, now: datetime, limit: int):
    """Boards to scan now: never-scanned first (directory order), then by nextDueAt."""
    never, due = [], []
    for b in boards:
        cp = checkpoints.get(key_of(b))
        if not cp or not cp.get("lastStartedAt"):
            never.append(b)
        elif (cp.get("nextDueAt") or now) <= now:
            due.append((cp.get("nextDueAt") or now, b))
    due.sort(key=lambda x: x[0])
    picked = never + [b for _, b in due]
    return picked[:limit] if limit else picked


def earliest_due(checkpoints: dict[str, dict], now: datetime) -> datetime | None:
    times = [cp["nextDueAt"] for cp in checkpoints.values() if cp.get("nextDueAt") and cp["nextDueAt"] > now]
    return min(times) if times else None
