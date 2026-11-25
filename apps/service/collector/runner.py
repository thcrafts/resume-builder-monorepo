"""Long-running collector loop.

    python -m collector.runner            # loop forever (npm run dev)
    python -m collector.runner --once     # one cycle, then exit
"""

from __future__ import annotations

import argparse
import csv
import io
import signal
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime, timedelta

from . import discover, net
from .adapters import SUPPORTED, jobs_workable_global, process_board
from .config import RunnerConfig, Settings
from .store import Store

STOP = threading.Event()
FLUSH_EVERY_SECONDS = 20
PROGRESS_EVERY = 100


def log(msg: str) -> None:
    print(f"[service {datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def _handle_stop(signum, _frame):
    if not STOP.is_set():
        log(f"received signal {signum}; finishing current requests and exiting")
    STOP.set()


# --- boards ----------------------------------------------------------------


def load_boards(cfg: RunnerConfig, force_refresh: bool = False) -> list[tuple[str, str, str]]:
    path = discover.BOARDS_FILE
    stale = not path.exists() or (
        time.time() - path.stat().st_mtime > cfg.discover_hours * 3600
    )
    if stale or force_refresh:
        log("refreshing board directory from public sources…")
        failures: list[str] = []
        try:
            boards = discover.build(failures=failures)
            if len(boards) >= 500 or not path.exists():
                counts = discover.write_boards(boards, failures)
                log(f"discovered {len(boards):,} boards {counts}")
            else:
                log(f"discovery returned only {len(boards)} boards; keeping previous list ({failures})")
        except Exception as exc:  # noqa: BLE001
            log(f"discovery failed: {exc}; using previous board list" if path.exists() else f"discovery failed: {exc}")
    if not path.exists():
        return []
    boards = []
    for row in csv.DictReader(io.StringIO(path.read_text(encoding="utf-8-sig"))):
        platform = (row.get("platform") or "").strip().lower().replace(" ", "")
        platform = "breezy" if platform == "breezyhr" else platform
        slug = (row.get("board_slug") or "").strip()
        if platform in SUPPORTED and slug:
            boards.append((platform, (row.get("company") or slug).strip(), slug))
    return interleave(list(dict.fromkeys(boards)))


def interleave(boards):
    """Round-robin platforms so no single ATS host gets hammered in a burst."""
    buckets: dict[str, list] = {}
    for b in boards:
        buckets.setdefault(b[0], []).append(b)
    out, size = [], max((len(v) for v in buckets.values()), default=0)
    for i in range(size):
        for bucket in buckets.values():
            if i < len(bucket):
                out.append(bucket[i])
    return out


# --- cycle -----------------------------------------------------------------


def run_cycle(cfg: RunnerConfig, store: Store, boards, settings: Settings) -> dict:
    stats = Counter()
    error_samples: list[str] = []
    started = time.monotonic()

    def record_error(err: str):
        stats["errors"] += 1
        if len(error_samples) < 50:
            error_samples.append(err)

    # The global Workable XML feed covers Workable boards. It is blocked on some
    # networks (HTTP 403); then scan Workable company boards one by one instead.
    last_workable = store.get_state("workable_global_at")
    global_ok = store.get_state("workable_global_ok")
    if not last_workable or datetime.now(UTC) - last_workable > timedelta(hours=cfg.workable_global_hours):
        try:
            rows = jobs_workable_global(settings)
            board = ("workable", "Workable", "workable_global_feed")
            stats["jobs"] += store.save_board(board, rows, scanned_ok=True, since=settings.since)
            global_ok = True
        except Exception as exc:  # noqa: BLE001
            global_ok = False
            record_error(f"Workable global XML: {str(exc)[:200]}")
            log(f"Workable global feed unavailable ({str(exc)[:80]}); scanning Workable boards individually")
        store.set_state("workable_global_at", datetime.now(UTC))
        store.set_state("workable_global_ok", global_ok)
        stats["indexed"] += store.index_pending()
    if global_ok:
        boards = [b for b in boards if b[0] != "workable"]

    # Skip boards that recently returned 404 / non-JSON twice in a row.
    known_failures = store.board_failures()
    now = datetime.now(UTC)
    skipped = {k for k, d in known_failures.items() if d.get("skipUntil") and d["skipUntil"] > now}
    boards = [b for b in boards if store.board_key(b) not in skipped]
    if cfg.max_boards:
        boards = boards[: cfg.max_boards]
    run_id = store.start_run(len(boards))
    log(f"cycle start: {len(boards):,} boards ({len(skipped):,} dead boards skipped), window since "
        f"{settings.since:%Y-%m-%d %H:%M} UTC, {cfg.workers} workers; platforms {dict(Counter(b[0] for b in boards))}")

    last_flush = time.monotonic()

    def guarded(board):
        if STOP.is_set():
            return [], None, True
        rows, err = process_board(settings, board)
        return rows, err, False

    executor = ThreadPoolExecutor(max_workers=cfg.workers)
    try:
        futures = {executor.submit(guarded, b): b for b in boards}
        for n, fut in enumerate(as_completed(futures), 1):
            board = futures[fut]
            rows, err, skipped = fut.result()
            if skipped:
                continue
            stats["boards"] += 1
            if err:
                record_error(err)
            try:
                store.record_board(board, err if err and net.is_dead_board_error(err) else None, known_failures)
                stats["jobs"] += store.save_board(board, rows, scanned_ok=err is None, since=settings.since)
            except Exception as exc:  # noqa: BLE001 - Mongo hiccup: keep scanning
                record_error(f"store {board[0]}/{board[2]}: {type(exc).__name__}: {str(exc)[:120]}")
            if time.monotonic() - last_flush > FLUSH_EVERY_SECONDS:
                stats["indexed"] += store.index_pending()
                last_flush = time.monotonic()
            if n % PROGRESS_EVERY == 0:
                store.update_run(run_id, boardsChecked=stats["boards"], jobsUpserted=stats["jobs"],
                                 errors=stats["errors"], errorSamples=error_samples)
                log(f"checked {n:,}/{len(boards):,} boards; jobs upserted {stats['jobs']:,}; errors {stats['errors']:,}")
            if STOP.is_set():
                break
    finally:
        executor.shutdown(wait=True, cancel_futures=True)

    stats["indexed"] += store.index_pending(limit=100_000)
    indexed = stats["indexed"]
    status = "stopped" if STOP.is_set() else "completed"
    duration = round(time.monotonic() - started)
    store.update_run(run_id, finishedAt=datetime.now(UTC), status=status, durationSec=duration,
                     boardsChecked=stats["boards"], jobsUpserted=stats["jobs"], errors=stats["errors"],
                     errorSamples=error_samples)
    log(f"cycle {status} in {duration}s: boards {stats['boards']:,}, jobs {stats['jobs']:,}, "
        f"errors {stats['errors']:,}, indexed {indexed:,}")
    return dict(stats)


def wait_until(deadline: float) -> None:
    while not STOP.is_set() and time.monotonic() < deadline:
        STOP.wait(min(5.0, max(0.0, deadline - time.monotonic())))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--once", action="store_true", help="Run one cycle and exit")
    parser.add_argument("--max-boards", type=int, default=None, help="Limit boards per cycle (debugging)")
    parser.add_argument("--refresh-boards", action="store_true", help="Force board discovery now")
    args = parser.parse_args(argv)

    signal.signal(signal.SIGINT, _handle_stop)
    signal.signal(signal.SIGTERM, _handle_stop)

    cfg = RunnerConfig.from_env()
    if args.max_boards is not None:
        cfg = RunnerConfig(**{**cfg.__dict__, "max_boards": max(0, args.max_boards)})
    net.set_host_interval(cfg.host_interval_ms)

    store = None
    while not STOP.is_set():
        try:
            store = store or Store(cfg)
            store.ensure_indexes()
            break
        except Exception as exc:  # noqa: BLE001 - Mongo not up yet
            store = None
            log(f"MongoDB not reachable ({type(exc).__name__}); retrying in 15s")
            wait_until(time.monotonic() + 15)
    if STOP.is_set() or store is None:
        return 0
    store.connect_typesense()
    store.index_pending()

    refresh = args.refresh_boards
    while not STOP.is_set():
        cycle_started = time.monotonic()
        try:
            boards = load_boards(cfg, force_refresh=refresh)
            refresh = False
            if not boards:
                log("no boards available yet; retrying in 5 minutes")
                wait_until(time.monotonic() + 300)
                continue
            settings = Settings.window(cfg.days, roles=cfg.roles)
            run_cycle(cfg, store, boards, settings)
        except Exception as exc:  # noqa: BLE001 - never let the service die
            log(f"cycle crashed: {type(exc).__name__}: {exc}")
        if args.once:
            break
        next_start = cycle_started + cfg.interval_min * 60
        if time.monotonic() < next_start:
            log(f"next cycle in {round((next_start - time.monotonic()) / 60)} min")
        wait_until(next_start)
    log("stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
