"""Long-running collector.

    python -m collector.runner            # run until stopped (npm run dev)
    python -m collector.runner --once     # scan the boards that are due now, then exit

There is no public "new job posted" push API for these ATSs, so the service
polls — adaptively (see schedule.py):

* every board keeps a checkpoint (last scan, last match, next due time);
* boards are scanned when due: never-scanned first, then oldest due first, so a
  restart resumes where the last run stopped instead of starting over;
* each scan fetches what was published since the newest job already collected
  (never more than MAX_CATCH_UP_DAYS back), and jobs already stored skip their
  detail call; one posting URL is one job, kept on the day it was first posted;
* one run record per service session (start, end, progress) in collector_runs;
  sessions killed without a clean stop are marked "interrupted" on next start.
"""

from __future__ import annotations

import argparse
import csv
import io
import signal
import threading
import time
from collections import Counter, deque
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from datetime import datetime, timedelta

from . import discover, net
from .adapters import SUPPORTED, ScanContext, jobs_workable_global, process_board
from .company_names import CompanyNames
from .compat import UTC
from .config import RunnerConfig, Settings
from .schedule import Intervals, board_window, due_boards, earliest_due, next_due
from .store import Store, board_key, platform_key

STOP = threading.Event()
FLUSH_EVERY_SECONDS = 20
PROGRESS_EVERY = 200
QUEUE_REFRESH_SECONDS = 60
BOARD_RELOAD_SECONDS = 3600
MAX_IDLE_SECONDS = 300
WORKABLE_FEED = ("workable", "Workable", "workable_global_feed")


def log(msg: str) -> None:
    print(f"[service {datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def _handle_stop(signum, _frame):
    if not STOP.is_set():
        log(f"received signal {signum}; finishing current requests and exiting")
    STOP.set()


def wait_seconds(seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while not STOP.is_set() and time.monotonic() < deadline:
        STOP.wait(min(5.0, max(0.0, deadline - time.monotonic())))


# --- boards ----------------------------------------------------------------


def load_boards(cfg: RunnerConfig, force_refresh: bool = False) -> list[tuple[str, str, str]]:
    path = discover.BOARDS_FILE
    stale = not path.exists() or (time.time() - path.stat().st_mtime > cfg.discover_hours * 3600)
    if stale or force_refresh:
        log("refreshing board directory from public sources…")
        failures: list[str] = []
        try:
            boards = discover.merge_with_previous(discover.build(failures=failures), failures)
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


def intervals(cfg: RunnerConfig) -> Intervals:
    return Intervals(
        hot=timedelta(minutes=cfg.hot_interval_min),
        warm=timedelta(minutes=cfg.warm_interval_min),
        cold=timedelta(minutes=cfg.cold_interval_min),
        max_catch_up=timedelta(days=cfg.max_catch_up_days),
        first_scan=timedelta(days=cfg.days),
    )


# --- one board -------------------------------------------------------------


def scan_board(cfg: RunnerConfig, store: Store, names: CompanyNames, board, checkpoint: dict | None,
               iv: Intervals, newest_posted: datetime | None = None) -> dict:
    """Runs in a worker thread: fetch, resolve the company name, persist."""
    started = datetime.now(UTC)
    since = board_window(started, (checkpoint or {}).get("lastSucceededAt"), newest_posted, iv)
    settings = Settings(roles=cfg.roles, since=since)
    known, rejected = store.board_scan_state(board, since)
    ctx = ScanContext(settings=settings, known=known, rejected=rejected)
    rows, err = process_board(ctx, board)
    result = {"board": board, "started": started, "since": since, "err": err, "ctx": ctx,
              "rows": len(rows), "saved": 0}
    try:
        if rows or ctx.seen_known:
            pk, slug = platform_key(board[0]), board[2]
            before = names.cached(pk, slug)
            name, source = names.resolve(pk, slug, directory_name=board[1], ats_name=ctx.ats_name,
                                         sample_url=ctx.sample_url, allow_network=bool(rows))
            for row in rows:
                row.update(company=name, company_slug=slug, company_source=source)
            if not before or before.get("name") != name:
                store.apply_company_name(board, name, source)
        result["saved"] = store.save_board(board, rows, scanned_ok=err is None, since=since,
                                           seen_ids=ctx.seen_known)
    except Exception as exc:  # noqa: BLE001 - Mongo hiccup: report, keep going
        result["err"] = result["err"] or f"store {board[0]}/{board[2]}: {type(exc).__name__}: {str(exc)[:120]}"
        result["store_failed"] = True
    return result


def checkpoint_fields(result: dict, checkpoint: dict | None, iv: Intervals) -> dict:
    cp = checkpoint or {}
    board, err, ctx = result["board"], result["err"], result["ctx"]
    now = datetime.now(UTC)
    ok = err is None
    dead = bool(err) and net.is_dead_board_error(err)
    failures = 0 if ok else int(cp.get("failures") or 0) + 1
    matched = result["rows"] > 0 or bool(ctx.seen_known)
    last_match = now if matched else cp.get("lastMatchAt")
    return {
        "platform": board[0],
        "slug": board[2],
        "lastStartedAt": result["started"],
        # The scan START is the safe resume point (postings published during the scan are re-checked).
        "lastSucceededAt": result["started"] if ok else cp.get("lastSucceededAt"),
        "lastMatchAt": last_match,
        "failures": failures,
        "lastError": (err or "")[:200] or None,
        "nextDueAt": next_due(now, ok=ok, dead=dead, failures=failures, last_match_at=last_match, iv=iv),
    }


# --- service loop ----------------------------------------------------------


class Service:
    def __init__(self, cfg: RunnerConfig, store: Store, once: bool):
        self.cfg, self.store, self.once = cfg, store, once
        self.iv = intervals(cfg)
        self.names = CompanyNames(store.company_names, fetch_html=net.fetch_html, fetch_json=net.get_json)
        self.stats = Counter()
        self.errors: list[str] = []
        self.pending_checkpoints: list = []
        self.boards: list = []
        self.checkpoints: dict[str, dict] = {}
        self.queue: deque = deque()
        self.in_flight: dict[Future, tuple] = {}
        self.workable_future: Future | None = None
        self.run_id = None
        self.coverage: dict = {}
        self.newest_posted: datetime | None = None

    # -- bookkeeping --

    def record_error(self, err: str) -> None:
        self.stats["errors"] += 1
        if len(self.errors) < 50:
            self.errors.append(err)

    def compute_coverage(self) -> None:
        now = datetime.now(UTC)
        keys = [board_key(b) for b in self.boards]
        scanned = [self.checkpoints[k] for k in keys if k in self.checkpoints and self.checkpoints[k].get("lastSucceededAt")]
        oldest = min((c["lastSucceededAt"] for c in scanned), default=None)
        self.coverage = {
            "boardsTotal": len(keys),
            "boardsScannedEver": len(scanned),
            "boardsDue": sum(1 for k in keys if (self.checkpoints.get(k) or {}).get("nextDueAt", now) <= now),
            "oldestCheckpoint": oldest,
            "hotBoards": sum(1 for c in scanned if c.get("lastMatchAt") and now - c["lastMatchAt"] <= timedelta(days=7)),
        }

    def flush(self, final: bool = False) -> None:
        try:
            self.store.save_checkpoints(self.pending_checkpoints)
            self.pending_checkpoints = []
        except Exception as exc:  # noqa: BLE001
            log(f"checkpoint write failed: {exc}")
        self.stats["indexed"] += self.store.index_pending(limit=100_000 if final else 5000)
        self.store.acquire_lease()  # renew
        self.store.update_run(self.run_id, boardsChecked=self.stats["boards"], jobsUpserted=self.stats["jobs"],
                              detailsSkipped=self.stats["skipped"], errors=self.stats["errors"],
                              errorSamples=self.errors, coverage=self.coverage)

    # -- workable global feed --

    def maybe_start_workable(self, executor: ThreadPoolExecutor) -> None:
        if self.workable_future is not None:
            return
        last = self.store.get_state("workable_global_at")
        if last and datetime.now(UTC) - last < timedelta(hours=self.cfg.workable_global_hours):
            return
        since = board_window(datetime.now(UTC), last if self.store.get_state("workable_global_ok") else None,
                             self.newest_posted, self.iv)
        settings = Settings(roles=self.cfg.roles, since=since)

        def task():
            rows = jobs_workable_global(settings)
            for row in rows:
                row.update(company_slug=row["company"], company_source="ats")  # feed carries real names
            return self.store.save_board(WORKABLE_FEED, rows, scanned_ok=True, since=since)

        self.workable_future = executor.submit(task)

    def finish_workable(self) -> None:
        fut, self.workable_future = self.workable_future, None
        try:
            self.stats["jobs"] += fut.result()
            ok = True
        except Exception as exc:  # noqa: BLE001
            ok = False
            self.record_error(f"Workable global XML: {str(exc)[:200]}")
            log(f"Workable global feed unavailable ({str(exc)[:80]}); scanning Workable boards individually")
        self.store.set_state("workable_global_at", datetime.now(UTC))
        self.store.set_state("workable_global_ok", ok)

    # -- queue --

    def refill_queue(self) -> None:
        now = datetime.now(UTC)
        try:
            # Catch-up anchor: the newest posting collected so far.
            self.newest_posted = self.store.latest_posted_at()
        except Exception as exc:  # noqa: BLE001 - keep the previous anchor
            log(f"newest posting lookup failed: {exc}")
        boards = self.boards
        if self.store.get_state("workable_global_ok"):
            boards = [b for b in boards if b[0] != "workable"]
        busy = {board_key(b) for b in self.in_flight.values()}
        limit = self.cfg.max_boards or 0
        picked = [b for b in due_boards(boards, self.checkpoints, board_key, now, 0) if board_key(b) not in busy]
        if limit:
            picked = picked[: max(0, limit - self.stats["boards"] - len(self.in_flight))]
        self.queue = deque(picked)
        self.compute_coverage()

    def handle(self, result: dict) -> None:
        board = result["board"]
        key = board_key(board)
        ctx: ScanContext = result["ctx"]
        self.stats["boards"] += 1
        self.stats["jobs"] += result["saved"]
        self.stats["skipped"] += ctx.details_skipped
        if result["err"]:
            self.record_error(result["err"])
        fields = checkpoint_fields(result, self.checkpoints.get(key), self.iv)
        self.checkpoints[key] = {**(self.checkpoints.get(key) or {}), **fields}
        self.pending_checkpoints.append((key, fields, sorted(ctx.new_rejected)))
        if self.stats["boards"] % PROGRESS_EVERY == 0:
            log(f"scanned {self.stats['boards']:,} boards (queue {len(self.queue):,}); jobs upserted "
                f"{self.stats['jobs']:,}; detail calls skipped {self.stats['skipped']:,}; errors {self.stats['errors']:,}")

    def run(self) -> None:
        self.run_id = self.store.start_run(mode="once" if self.once else "continuous")
        self.boards = load_boards(self.cfg)
        self.checkpoints = self.store.load_checkpoints()
        self.refill_queue()
        c = self.coverage
        log(f"session start: {c['boardsTotal']:,} boards, {c['boardsTotal'] - c['boardsScannedEver']:,} never scanned, "
            f"{c['boardsDue']:,} due now; oldest checkpoint {c['oldestCheckpoint'] or 'n/a'}")
        last_flush = last_refill = last_reload = time.monotonic()
        executor = ThreadPoolExecutor(max_workers=self.cfg.workers + 1)
        status = "completed"
        try:
            while not STOP.is_set():
                now_m = time.monotonic()
                if not self.once and now_m - last_reload > BOARD_RELOAD_SECONDS:
                    self.boards = load_boards(self.cfg) or self.boards
                    last_reload = now_m
                if not self.once:
                    self.maybe_start_workable(executor)
                if not self.queue and now_m - last_refill > QUEUE_REFRESH_SECONDS and not self.once:
                    self.refill_queue()
                    last_refill = now_m
                while self.queue and len(self.in_flight) < self.cfg.workers and not STOP.is_set():
                    board = self.queue.popleft()
                    cp = self.checkpoints.get(board_key(board))
                    fut = executor.submit(scan_board, self.cfg, self.store, self.names, board, cp, self.iv,
                                          self.newest_posted)
                    self.in_flight[fut] = board

                waiting = list(self.in_flight) + ([self.workable_future] if self.workable_future else [])
                if waiting:
                    done, _ = wait(waiting, timeout=5, return_when=FIRST_COMPLETED)
                    for fut in done:
                        if fut is self.workable_future:
                            self.finish_workable()
                            continue
                        self.in_flight.pop(fut, None)
                        self.handle(fut.result())
                elif self.once:
                    break
                else:
                    nxt = earliest_due(self.checkpoints, datetime.now(UTC))
                    sleep_for = MAX_IDLE_SECONDS if nxt is None else min(
                        MAX_IDLE_SECONDS, max(5.0, (nxt - datetime.now(UTC)).total_seconds()))
                    self.flush()
                    log(f"idle: {len(self.boards):,} boards, none due; next scan at "
                        f"{nxt.astimezone().strftime('%H:%M') if nxt else 'n/a'}")
                    wait_seconds(sleep_for)
                    self.refill_queue()
                    last_refill = time.monotonic()
                if time.monotonic() - last_flush > FLUSH_EVERY_SECONDS:
                    self.flush()
                    last_flush = time.monotonic()
            if STOP.is_set():
                status = "stopped"
        except Exception as exc:  # noqa: BLE001 - never let the service die silently
            status = "crashed"
            self.record_error(f"service crashed: {type(exc).__name__}: {exc}")
            log(f"service crashed: {type(exc).__name__}: {exc}")
        finally:
            executor.shutdown(wait=True, cancel_futures=True)
            for fut in list(self.in_flight):
                if fut.done() and not fut.cancelled():
                    self.handle(fut.result())
            self.compute_coverage()
            self.flush(final=True)
            self.store.update_run(self.run_id, status=status, finishedAt=datetime.now(UTC))
            log(f"session {status}: boards {self.stats['boards']:,}, jobs {self.stats['jobs']:,}, "
                f"detail calls skipped {self.stats['skipped']:,}, errors {self.stats['errors']:,}, "
                f"indexed {self.stats['indexed']:,}")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--once", action="store_true", help="Scan boards that are due now, then exit")
    parser.add_argument("--max-boards", type=int, default=None, help="Limit boards scanned (debugging)")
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
            wait_seconds(15)
    if STOP.is_set() or store is None:
        return 0

    while not STOP.is_set() and not store.acquire_lease():
        log(f"another collector is running ({store.lease_holder()}); waiting…")
        wait_seconds(30)
    if STOP.is_set():
        return 0
    try:
        interrupted = store.mark_interrupted_runs()
        if interrupted:
            log(f"marked {interrupted} previous session(s) as interrupted")
        if args.refresh_boards:
            load_boards(cfg, force_refresh=True)
        service = Service(cfg, store, once=args.once)
        cleaned = store.migrate_clean_urls()
        if cleaned:
            log(f"removed time parameters from {cleaned:,} stored job links")
        tagged = store.migrate_emea_regions()
        if tagged:
            log(f"tagged {tagged:,} stored jobs with the EMEA region")
        migrated = store.migrate_company_names(service.names)
        if migrated:
            log(f"renamed {migrated:,} stored jobs from slug-style company names")
        store.connect_typesense()
        store.index_pending()
        service.run()
    finally:
        store.release_lease()
    log("stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
