"""Store behaviour against a real MongoDB, in a throwaway database.

Skipped when MongoDB is not reachable. Never touches the app database.
"""

import os
import uuid
from datetime import datetime, timedelta
from unittest import SkipTest, TestCase

from collector.company_names import CompanyNames
from collector.compat import UTC
from collector.config import RunnerConfig
from collector.store import COMPANY_MIGRATION, Store, job_id_for

NOW = datetime.now(UTC)


def config(db_name: str) -> RunnerConfig:
    return RunnerConfig(
        database_url=f"mongodb://127.0.0.1:27017/{db_name}", typesense_host="localhost", typesense_port=1,
        typesense_protocol="http", typesense_api_key="x", workers=1, days=3, max_catch_up_days=3,
        hot_interval_min=30, warm_interval_min=240, cold_interval_min=720, roles="software-ai",
        workable_global_hours=6, discover_hours=24, host_interval_ms=0, max_boards=0,
    )


def row(**kw):
    base = dict(platform="Lever", board_slug="acme", job_id="j1", url="https://jobs.lever.co/acme/j1",
                company="Acme", company_slug="acme", company_source="ats", title="Backend Engineer",
                location="Remote", regions=["Worldwide"], posted_at=NOW - timedelta(hours=1), date_only=False,
                date_source="createdAt", description="Build things", salary=None, employment_type=None)
    base.update(kw)
    return base


class StoreMongoTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db_name = f"collector_test_{os.getpid()}_{uuid.uuid4().hex[:6]}"
        try:
            cls.store = Store(config(cls.db_name))
            cls.store.client.admin.command("ping")
        except Exception as exc:  # noqa: BLE001
            raise SkipTest(f"MongoDB not reachable: {exc}") from exc
        cls.store.ensure_indexes()

    @classmethod
    def tearDownClass(cls):
        cls.store.client.drop_database(cls.db_name)

    def setUp(self):
        for name in ("jobs", "collector_runs", "collector_state", "collector_boards", "company_names"):
            self.store.db[name].delete_many({})

    def indexed_flag(self, r):
        return self.store.jobs.find_one({"_id": job_id_for(r)})["indexed"]

    def test_reindex_only_when_visible_fields_change(self):
        r = row()
        self.store.upsert([r])
        self.assertFalse(self.indexed_flag(r))
        self.store.jobs.update_many({}, {"$set": {"indexed": True}})
        self.store.upsert([row()])  # identical
        self.assertTrue(self.indexed_flag(r))
        self.store.upsert([row(title="Senior Backend Engineer")])
        self.assertFalse(self.indexed_flag(r))

    def test_seen_known_jobs_are_not_closed(self):
        board = ("lever", "Acme", "acme")
        r1, r2 = row(job_id="j1"), row(job_id="j2", url="https://jobs.lever.co/acme/j2", title="Frontend Engineer")
        self.store.upsert([r1, r2])
        since = NOW - timedelta(days=3)
        # j1 was skipped as known (seen), j2 vanished from the board.
        self.store.save_board(board, [], scanned_ok=True, since=since, seen_ids={job_id_for(r1)})
        self.assertIsNone(self.store.jobs.find_one({"_id": job_id_for(r1)})["closedAt"])
        self.assertIsNotNone(self.store.jobs.find_one({"_id": job_id_for(r2)})["closedAt"])
        known, rejected = self.store.board_scan_state(board, since)
        self.assertEqual(known["j1"], job_id_for(r1))
        self.assertEqual(known["https://jobs.lever.co/acme/j1"], job_id_for(r1))
        self.assertEqual(rejected, set())

    def test_same_url_is_one_job_on_its_first_day(self):
        first = row(posted_at=NOW - timedelta(days=5))
        self.store.upsert([first])
        # Re-posted: new ATS id, newer date, same link (with a cache-buster).
        again = row(job_id="j1-repost", url="https://jobs.lever.co/acme/j1?t=1764800000", posted_at=NOW)
        self.store.upsert([again])
        docs = list(self.store.jobs.find())
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0]["_id"], job_id_for(first))
        self.assertEqual(docs[0]["externalId"], "j1")
        self.assertEqual(int(docs[0]["postedAt"].timestamp()), int(first["posted_at"].timestamp()))

    def test_same_url_on_two_boards_is_one_job(self):
        a = row()
        b = row(platform="Workable", board_slug="workable-feed", job_id="w9", posted_at=NOW - timedelta(days=1))
        self.store.upsert([a, b])
        self.store.upsert([row(platform="Workable", board_slug="other", job_id="w10")])
        docs = list(self.store.jobs.find())
        self.assertEqual(len(docs), 1)
        self.assertEqual(int(docs[0]["postedAt"].timestamp()), int(b["posted_at"].timestamp()))

    def test_redated_open_job_is_still_known(self):
        board = ("lever", "Acme", "acme")
        self.store.upsert([row(posted_at=NOW - timedelta(days=20))])
        known, _ = self.store.board_scan_state(board, NOW - timedelta(days=1))
        self.assertIn("j1", known)

    def test_latest_posted_at_ignores_future_dates(self):
        self.assertIsNone(self.store.latest_posted_at())
        self.store.upsert([row(posted_at=NOW - timedelta(hours=2)),
                           row(job_id="j2", url="https://jobs.lever.co/acme/j2", title="Data Engineer",
                               posted_at=NOW + timedelta(days=30))])
        got = self.store.latest_posted_at()
        self.assertEqual(int(got.timestamp()), int((NOW - timedelta(hours=2)).timestamp()))

    def test_verified_name_is_not_downgraded(self):
        r = row(company="3Y Health", company_source="jsonld")
        self.store.upsert([r])
        self.store.upsert([row(company="3y Health", company_source="heuristic")])
        doc = self.store.jobs.find_one({"_id": job_id_for(r)})
        self.assertEqual((doc["company"], doc["companySource"]), ("3Y Health", "jsonld"))

    def test_company_migration_rewrites_slug_names_once(self):
        self.store.jobs.insert_many([
            {"_id": "a", "company": "3y-health", "platformKey": "ashby", "boardSlug": "3y-health"},
            {"_id": "b", "company": "Activate Group Limited", "platformKey": "breezy",
             "boardSlug": "activate-group-limited"},
            {"_id": "c", "company": "Stripe, Inc.", "platformKey": "greenhouse", "boardSlug": "stripe"},
        ])
        names = CompanyNames(self.store.company_names)
        self.assertEqual(self.store.migrate_company_names(names), 2)
        by_id = {d["_id"]: d for d in self.store.jobs.find()}
        self.assertEqual(by_id["a"]["company"], "3Y Health")
        self.assertEqual(by_id["b"]["company"], "Activate Group Ltd")
        self.assertEqual(by_id["c"]["company"], "Stripe, Inc.")
        self.assertFalse(by_id["a"]["indexed"])
        self.assertTrue(self.store.get_state(COMPANY_MIGRATION))
        self.assertEqual(self.store.migrate_company_names(names), 0)

    def test_checkpoints_and_rejected_ids_are_capped(self):
        board = ("lever", "Acme", "acme")
        self.store.save_checkpoints([("lever|acme", {"lastSucceededAt": NOW, "nextDueAt": NOW}, ["x1", "x2"])])
        self.store.save_checkpoints([("lever|acme", {"lastSucceededAt": NOW}, [f"y{i}" for i in range(2000)])])
        _, rejected = self.store.board_scan_state(board, NOW)
        self.assertEqual(len(rejected), 1500)
        self.assertIn("y1999", rejected)
        cps = self.store.load_checkpoints()
        self.assertNotIn("rejectedIds", cps["lever|acme"])

    def test_lease_and_interrupted_runs(self):
        self.assertTrue(self.store.acquire_lease())
        other = Store(config(self.db_name))
        other.instance_id = "other-host:1"
        self.assertFalse(other.acquire_lease())  # live lease held
        self.store.state.update_one({"_id": "lease"}, {"$set": {"expiresAt": NOW - timedelta(minutes=1)}})
        self.assertTrue(other.acquire_lease())  # expired lease can be taken over

        run_id = other.start_run()
        self.assertEqual(self.store.mark_interrupted_runs(), 1)
        run = self.store.runs.find_one({"_id": run_id})
        self.assertEqual(run["status"], "interrupted")
        self.assertIsNotNone(run["finishedAt"])

    def test_lease_of_dead_local_process_is_taken_over(self):
        import socket

        self.store.state.update_one({"_id": "lease"}, {"$set": {
            "owner": f"{socket.gethostname()}:999999", "expiresAt": NOW + timedelta(minutes=3)}}, upsert=True)
        self.assertTrue(self.store.acquire_lease())

    def test_migration_v2_relabels_old_generated_names(self):
        self.store.jobs.insert_many([
            {"_id": "w", "company": "Aamc", "companySource": "directory", "platformKey": "workday",
             "boardSlug": "https://aamc.wd5.myworkdayjobs.com/aamc"},
            {"_id": "d", "company": "Anaconda, Inc.", "companySource": "directory", "platformKey": "greenhouse",
             "boardSlug": "anaconda"},
        ])
        self.store.migrate_company_names(CompanyNames(self.store.company_names))
        by_id = {d["_id"]: d for d in self.store.jobs.find()}
        self.assertEqual((by_id["w"]["company"], by_id["w"]["companySource"]), ("Aamc", "heuristic"))
        self.assertEqual(by_id["d"]["companySource"], "directory")

    def test_url_clean_migration_only_touches_changed_rows(self):
        from datetime import datetime as _dt

        now = int(_dt.now(UTC).timestamp())
        self.store.jobs.insert_many([
            {"_id": "a", "url": f"https://x.com/jobs/1?t={now}", "canonicalUrl": f"https://x.com/jobs/1?t={now}", "indexed": True},
            {"_id": "b", "url": "https://x.com/jobs?gh_jid=8959715002", "canonicalUrl": "https://x.com/jobs?gh_jid=8959715002", "indexed": True},
        ])
        self.assertEqual(self.store.migrate_clean_urls(), 1)
        a, b = self.store.jobs.find_one({"_id": "a"}), self.store.jobs.find_one({"_id": "b"})
        self.assertEqual((a["url"], a["indexed"]), ("https://x.com/jobs/1", False))
        self.assertTrue(b["indexed"])
        self.assertEqual(self.store.migrate_clean_urls(), 0)

    def test_emea_migration_adds_the_tag_and_keeps_others(self):
        self.store.jobs.insert_many([
            {"_id": "a", "location": "Remote - EMEA", "regions": ["UK", "Europe"], "indexed": True},
            {"_id": "b", "location": "Dubai, UAE", "regions": ["Unspecified"], "indexed": True},
            {"_id": "c", "location": "Berlin, Germany", "regions": ["Europe"], "indexed": True},
            {"_id": "d", "location": "Remote - Africa", "regions": ["Worldwide"], "indexed": True},
        ])
        self.assertEqual(self.store.migrate_emea_regions(), 2)
        by_id = {d["_id"]: d for d in self.store.jobs.find()}
        self.assertEqual((by_id["a"]["regions"], by_id["a"]["indexed"]), (["UK", "EMEA", "Europe"], False))
        self.assertEqual(by_id["b"]["regions"], ["EMEA"])
        self.assertEqual((by_id["c"]["regions"], by_id["c"]["indexed"]), (["Europe"], True))
        self.assertEqual(by_id["d"]["regions"], ["Worldwide"])
        self.assertEqual(self.store.migrate_emea_regions(), 0)
