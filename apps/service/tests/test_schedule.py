from datetime import datetime, timedelta
from unittest import TestCase

from collector.adapters import ScanContext
from collector.compat import UTC
from collector.config import Settings
from collector.runner import checkpoint_fields
from collector.schedule import Intervals, board_window, due_boards, earliest_due, next_due

NOW = datetime(2026, 11, 25, 12, tzinfo=UTC)
IV = Intervals()


class WindowTests(TestCase):
    def test_nothing_collected_uses_first_window(self):
        self.assertEqual(board_window(NOW, None, None, IV), NOW - timedelta(days=3))

    def test_starts_from_newest_collected_posting(self):
        newest = NOW - timedelta(days=1)
        self.assertEqual(board_window(NOW, None, newest, IV), newest - timedelta(hours=6))
        self.assertEqual(board_window(NOW, NOW - timedelta(hours=1), newest, IV), newest - timedelta(hours=6))

    def test_never_more_than_three_days_back(self):
        self.assertEqual(board_window(NOW, None, NOW - timedelta(days=10), IV), NOW - timedelta(days=3))
        self.assertEqual(board_window(NOW, None, NOW - timedelta(days=2, hours=20), IV), NOW - timedelta(days=3))

    def test_failing_board_catches_up_from_its_last_scan(self):
        last = NOW - timedelta(days=2)
        self.assertEqual(board_window(NOW, last, NOW - timedelta(hours=1), IV), last - timedelta(hours=6))
        self.assertEqual(board_window(NOW, NOW - timedelta(days=9), NOW, IV), NOW - timedelta(days=3))


class IntervalTests(TestCase):
    def test_tiers(self):
        self.assertEqual(next_due(NOW, ok=True, dead=False, failures=0, last_match_at=NOW - timedelta(days=1), iv=IV),
                         NOW + timedelta(minutes=30))
        self.assertEqual(next_due(NOW, ok=True, dead=False, failures=0, last_match_at=NOW - timedelta(days=10), iv=IV),
                         NOW + timedelta(hours=4))
        self.assertEqual(next_due(NOW, ok=True, dead=False, failures=0, last_match_at=None, iv=IV),
                         NOW + timedelta(hours=12))
        self.assertEqual(next_due(NOW, ok=True, dead=False, failures=0, last_match_at=NOW - timedelta(days=60), iv=IV),
                         NOW + timedelta(hours=12))

    def test_errors_back_off(self):
        self.assertEqual(next_due(NOW, ok=False, dead=False, failures=1, last_match_at=None, iv=IV), NOW + timedelta(hours=1))
        self.assertEqual(next_due(NOW, ok=False, dead=False, failures=2, last_match_at=None, iv=IV), NOW + timedelta(hours=2))
        self.assertEqual(next_due(NOW, ok=False, dead=False, failures=9, last_match_at=None, iv=IV), NOW + timedelta(hours=4))
        self.assertEqual(next_due(NOW, ok=False, dead=True, failures=1, last_match_at=None, iv=IV), NOW + timedelta(hours=1))
        self.assertEqual(next_due(NOW, ok=False, dead=True, failures=2, last_match_at=None, iv=IV), NOW + timedelta(days=7))


class QueueTests(TestCase):
    def test_never_scanned_first_then_oldest_due(self):
        boards = [("lever", "a", "a"), ("lever", "b", "b"), ("lever", "c", "c"), ("lever", "d", "d")]
        cps = {
            "a": {"lastStartedAt": NOW, "nextDueAt": NOW - timedelta(minutes=5)},
            "b": {"lastStartedAt": NOW, "nextDueAt": NOW + timedelta(hours=1)},  # not due
            "d": {"lastStartedAt": NOW, "nextDueAt": NOW - timedelta(hours=2)},
        }
        picked = due_boards(boards, cps, lambda b: b[2], NOW, 0)
        self.assertEqual([b[2] for b in picked], ["c", "d", "a"])
        self.assertEqual(earliest_due(cps, NOW), NOW + timedelta(hours=1))
        self.assertEqual(len(due_boards(boards, cps, lambda b: b[2], NOW, 2)), 2)


class CheckpointTests(TestCase):
    def result(self, err=None, rows=0, seen=()):
        ctx = ScanContext(settings=Settings())
        ctx.seen_known.update(seen)
        return {"board": ("lever", "Acme", "acme"), "started": NOW, "since": NOW, "err": err, "ctx": ctx,
                "rows": rows, "saved": rows}

    def test_success_with_matches_is_hot_and_resumes_from_scan_start(self):
        fields = checkpoint_fields(self.result(rows=2), None, IV)
        self.assertEqual(fields["lastSucceededAt"], NOW)
        self.assertIsNotNone(fields["lastMatchAt"])
        self.assertLessEqual(fields["nextDueAt"] - datetime.now(UTC), timedelta(minutes=31))

    def test_known_jobs_still_count_as_matches(self):
        fields = checkpoint_fields(self.result(seen={"x"}), None, IV)
        self.assertIsNotNone(fields["lastMatchAt"])

    def test_failure_keeps_previous_success_point(self):
        prev = {"lastSucceededAt": NOW - timedelta(days=1), "failures": 1}
        fields = checkpoint_fields(self.result(err="lever/acme: HTTP Error 404: Not Found"), prev, IV)
        self.assertEqual(fields["lastSucceededAt"], prev["lastSucceededAt"])
        self.assertEqual(fields["failures"], 2)
        self.assertGreater(fields["nextDueAt"] - datetime.now(UTC), timedelta(days=6))
