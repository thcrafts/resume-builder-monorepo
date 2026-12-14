from datetime import datetime, timedelta
from io import BytesIO
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

from collector import himalayas, monthly, net
from collector.adapters import ScanContext, process_board
from collector.compat import UTC
from collector.config import Settings
from collector.runner import checkpoint_fields
from collector.schedule import Intervals, board_window


class RecoveryTests(TestCase):
    def test_failed_detail_keeps_window_and_recovers_on_later_scan(self):
        now = datetime.now(UTC)
        old = now - timedelta(days=9)
        board = ("greenhouse", "Example", "example")
        listing = {
            "title": "Senior Software Engineer", "id": 4,
            "location": {"name": "Remote"}, "absolute_url": "https://example.org/jobs/4",
        }
        detail = {**listing, "first_published": (now - timedelta(days=6)).isoformat()}
        ctx = ScanContext(Settings(since=board_window(now, old, Intervals())))
        with patch("collector.adapters._get_json", side_effect=[
            {"jobs": [listing]}, URLError("network is unreachable"),
        ]):
            rows, error = process_board(ctx, board)
        self.assertEqual(rows, [])
        event = {"board": board, "started": now, "err": error, "ctx": ctx, "rows": 0}
        fields = checkpoint_fields(event, {"lastSucceededAt": old}, Intervals())
        self.assertEqual(fields["lastSucceededAt"], old)
        self.assertEqual(fields["pendingRequests"], ["4"])
        with patch("collector.adapters._get_json", side_effect=[{"jobs": [listing]}, detail]):
            rows, error = process_board(ScanContext(ctx.settings), board)
        self.assertIsNone(error)
        self.assertEqual(rows[0]["job_id"], "4")

    def test_conditional_request_reuses_feed(self):
        response = Mock()
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock()
        response.read.return_value = b'{"jobs":[]}'
        response.headers = {"ETag": '"v1"'}
        url = "https://example.org/conditional"
        unchanged = HTTPError(url, 304, "Not Modified", {}, BytesIO())
        with patch("collector.net.urlopen", side_effect=[response, unchanged]) as fetch:
            self.assertEqual(net.get_json(url), net.get_json(url))
        self.assertEqual(fetch.call_args.args[0].get_header("If-none-match"), '"v1"')


class MonthlyReviewTests(TestCase):
    def test_partial_directory_keeps_existing_and_reports_verified_addition(self):
        existing = ("lever", "Existing", "existing")
        valid = ("ashby", "New", "new")
        invalid = ("greenhouse", "Gone", "gone")
        store = Mock()
        store.get_state.return_value = None
        store.jobs.count_documents.return_value = 2

        def discover_with_gap(*, failures):
            failures.append("one directory unavailable")
            return [existing, valid, invalid]

        with (
            patch("collector.monthly.discover.read_boards", return_value=[existing]),
            patch("collector.monthly.discover.build", side_effect=discover_with_gap),
            patch("collector.monthly.discover.write_boards") as write,
        ):
            report = monthly.review(store, "2026-12", lambda board: {"err": None if board == valid else "404"},
                                    lambda: False, Mock())
        self.assertCountEqual(write.call_args.args[0], [existing, valid])
        self.assertEqual(report["status"], "gaps")
        self.assertEqual(report["boardsAdded"], 1)
        self.assertEqual(report["matchingJobs"], 2)

    def test_no_new_boards_still_completes_report(self):
        store = Mock()
        store.get_state.return_value = None
        with (
            patch("collector.monthly.discover.read_boards", return_value=[]),
            patch("collector.monthly.discover.build", return_value=[]),
            patch("collector.monthly.discover.write_boards"),
        ):
            report = monthly.review(store, "2026-12", Mock(), lambda: False, Mock())
        self.assertEqual((report["status"], report["boardsAdded"], report["matchingJobs"]), ("complete", 0, 0))


class HimalayasTests(TestCase):
    def test_restricted_job_is_not_worldwide_and_expired_job_is_not_imported(self):
        now = datetime.now(UTC)
        job = {
            "guid": "1", "companyName": "Example", "title": "Senior Software Engineer",
            "applicationLink": "https://himalayas.app/companies/example/jobs/software",
            "pubDate": int(now.timestamp()) - 7200, "expiryDate": int(now.timestamp()) + 7200,
            "locationRestrictions": ["United States"], "description": "Work from anywhere in the world.",
        }
        expired = {**job, "guid": "2", "expiryDate": int(now.timestamp()) - 1}
        unrelated = {**job, "guid": "3", "title": "Personal Trainer"}
        zones_only = {**job, "guid": "4", "locationRestrictions": [], "timezoneRestrictions": [-5, 5.5]}
        with patch("collector.himalayas.net.get_json", return_value={"jobs": [job, expired, unrelated, zones_only]}):
            rows, cursor = himalayas.collect(Settings(), now)
        self.assertIsNone(cursor)
        self.assertEqual([row["job_id"] for row in rows], ["1", "4"])
        self.assertEqual(rows[0]["regions"], ["US"])
        self.assertEqual(rows[1]["location"], "UTC-5, UTC+5.5")
        self.assertEqual(rows[1]["regions"], ["Unspecified"])

    def test_page_budget_returns_cursor_for_next_poll(self):
        now = datetime.now(UTC)
        with (
            patch("collector.himalayas.MAX_PAGES", 1),
            patch("collector.himalayas.net.get_json", return_value={"jobs": [], "nextCursor": "page-3"}) as fetch,
        ):
            _, cursor = himalayas.collect(Settings(), now, "page-2")
        self.assertEqual(cursor, "page-3")
        self.assertIn("cursor=page-2", fetch.call_args.args[0])
