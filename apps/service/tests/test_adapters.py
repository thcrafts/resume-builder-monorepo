import io
from datetime import datetime, timedelta
from unittest import TestCase
from unittest.mock import patch
from urllib.error import HTTPError

from collector import adapters
from collector.compat import UTC
from collector.config import Settings
from collector.store import canonical_url, fingerprint, job_id_for, platform_key

NOW = datetime.now(UTC)
NOW_ISO = NOW.isoformat(timespec="seconds")
TODAY = NOW.date().isoformat()


def window():
    return Settings(roles="software-ai", since=NOW - timedelta(days=3))


class MakeRecordTests(TestCase):
    def job(self, **kw):
        base = dict(title="Senior Software Engineer", location="Remote - United States", remote=True,
                    date=NOW_ISO, id="1", url="https://example.com/1", date_source="releasedDate",
                    description="<p>Build APIs</p>")
        base.update(kw)
        return base

    def test_record_shape(self):
        r = adapters.make_record(window(), "SmartRecruiters", "Acme", "acme", self.job(salary="$100k"))
        self.assertEqual(r["regions"], ["US"])
        self.assertEqual(r["description"], "Build APIs")
        self.assertEqual(r["salary"], "$100k")
        self.assertFalse(r["date_only"])
        self.assertEqual(r["posted_at"].tzinfo, UTC)

    def test_rejections(self):
        s = window()
        self.assertIsNone(adapters.make_record(s, "X", "A", "a", self.job(title="Account Executive")))
        self.assertIsNone(adapters.make_record(s, "X", "A", "a", self.job(location="Hybrid - US")))
        self.assertIsNone(adapters.make_record(s, "X", "A", "a", self.job(workplace="on-site")))
        self.assertIsNone(adapters.make_record(s, "X", "A", "a", self.job(date=None)))
        old = (NOW - timedelta(days=10)).isoformat()
        self.assertIsNone(adapters.make_record(s, "X", "A", "a", self.job(date=old)))

    def test_future_dates_are_clamped(self):
        future = (NOW + timedelta(days=5)).isoformat()
        r = adapters.make_record(window(), "X", "A", "a", self.job(date=future))
        self.assertLessEqual(r["posted_at"], datetime.now(UTC))

    def test_date_only(self):
        # Yesterday: today's 12:00 UTC can still be in the future and get clamped.
        yesterday = (NOW - timedelta(days=1)).date().isoformat()
        r = adapters.make_record(window(), "X", "A", "a", self.job(date=yesterday))
        self.assertTrue(r["date_only"])
        self.assertEqual(r["posted_at"].hour, 12)


class AdapterFixtureTests(TestCase):
    """Every adapter admits a remote software posting from fixture responses."""

    def test_all_adapters(self):
        gh = dict(jobs=[dict(title="Backend Engineer", location={"name": "Remote, United States"},
                             first_published=NOW_ISO, id=1, absolute_url="https://example.com/1",
                             content="&lt;p&gt;Remote role&lt;/p&gt;")])
        ashby = dict(jobs=[dict(title="AI Engineer", location="Remote - UK", workplaceType="Remote",
                                publishedAt=NOW_ISO, isListed=True, jobUrl="https://jobs.ashbyhq.com/acme/2",
                                descriptionHtml="<p>Hi</p>", employmentType="FullTime",
                                compensation={"compensationTierSummary": "$150K – $180K"})])
        workable = dict(jobs=[dict(title="Python Developer", locations=[{"country": "United States", "city": "Remote"}],
                                   workplace_type="remote", published_on=TODAY, shortcode="3",
                                   url="https://example.com/3")])
        sr_list = dict(content=[dict(name="Data Engineer", location={"country": "United Kingdom", "remote": True,
                                                                     "locationType": "REMOTE"},
                                     releasedDate=NOW_ISO, id="4")], totalFound=1)
        sr_detail = dict(jobAd={"sections": {"jobDescription": {"title": "Job", "text": "<p>Pipelines</p>"}}})
        recruitee = dict(offers=[dict(title="Frontend Engineer", country="US", remote=True,
                                      published_at=NOW_ISO, id=5, careers_url="https://example.com/5")])
        breezy = [dict(name="DevOps Engineer", location={"country": "United Kingdom", "is_remote": True},
                       published_date=NOW_ISO, id=6, url="https://example.com/6")]
        wd_list = dict(jobPostings=[dict(title="Software Engineer", externalPath="/job/abc",
                                         locationsText="United Kingdom")], total=1)
        wd_detail = dict(jobPostingInfo={"startDate": TODAY, "workplaceType": "Remote", "location": "United Kingdom",
                                         "jobReqId": "WD-7", "jobDescription": "<p>Remote role</p>"})
        bamboo_list = dict(result=[dict(id=8, jobOpeningName="Platform Engineer", location={"country": "United States"})])
        bamboo_detail = dict(result={"jobOpening": {"datePosted": TODAY, "isRemote": True, "description": "Fully remote"}})
        lever = [dict(id="a", text="Backend Engineer", workplaceType="remote",
                      createdAt=int(NOW.timestamp() * 1000), categories={"location": "Remote - US", "commitment": "Full-time"},
                      hostedUrl="https://jobs.lever.co/acme/a", description="<p>Intro</p>",
                      lists=[{"text": "Requirements", "content": "<li>Go</li>"}],
                      salaryRange={"min": 100, "max": 200, "currency": "USD", "interval": "per-year-salary"})]

        def fake(url, payload=None):
            if "boards-api.greenhouse.io" in url:
                return gh["jobs"][0] if "/jobs/1" in url else gh
            if "api.ashbyhq.com" in url:
                return ashby
            if "apply.workable.com" in url:
                return workable
            if "api.smartrecruiters.com" in url:
                return sr_detail if "/postings/4" in url else sr_list
            if "recruitee.com" in url:
                return recruitee
            if "breezy.hr" in url:
                return breezy
            if "myworkdayjobs.com" in url:
                return wd_detail if "/job/abc" in url else wd_list
            if "bamboohr.com" in url:
                return bamboo_detail if "/detail" in url else bamboo_list
            if "lever.co" in url:
                return lever
            raise AssertionError("Unexpected URL " + url)

        boards = [
            ("greenhouse", "GH", "example"), ("ashby", "Ashby", "example"), ("workable", "Workable", "example"),
            ("smartrecruiters", "SR", "example"), ("recruitee", "Recruitee", "example"),
            ("breezy", "Breezy", "example"), ("workday", "Workday", "https://acme.wd5.myworkdayjobs.com/External"),
            ("bamboohr", "BambooHR", "example"), ("lever", "Lever", "acme"),
        ]
        with patch.object(adapters, "_get_json", side_effect=fake):
            for board in boards:
                with self.subTest(ats=board[0]):
                    rows, err = adapters.process_board(window(), board)
                    self.assertIsNone(err)
                    self.assertEqual(len(rows), 1)
                    self.assertTrue(set(rows[0]["regions"]) & {"US", "UK"})
            rows, _ = adapters.process_board(window(), ("smartrecruiters", "SR", "example"))
            self.assertIn("Pipelines", rows[0]["description"])
            rows, _ = adapters.process_board(window(), ("ashby", "Ashby", "example"))
            self.assertEqual(rows[0]["salary"], "$150K – $180K")
            rows, _ = adapters.process_board(window(), ("lever", "Lever", "acme"))
            self.assertIn("- Go", rows[0]["description"])
            self.assertEqual(rows[0]["salary"], "USD 100-200 per year salary")
            rows, _ = adapters.process_board(window(), ("greenhouse", "GH", "example"))
            self.assertEqual(rows[0]["description"], "Remote role")

    def test_lever_eu_fallback_and_filters(self):
        now_ms = int(NOW.timestamp() * 1000)
        postings = [
            dict(id="a", text="Backend Engineer", workplaceType="remote", createdAt=now_ms, country="GB",
                 categories={"location": "London", "allLocations": ["London"]}, hostedUrl="https://jobs.lever.co/acme/a"),
            dict(id="b", text="Backend Engineer", workplaceType="hybrid", createdAt=now_ms,
                 categories={"location": "Remote - US"}),
            dict(id="c", text="Recruiter", workplaceType="remote", createdAt=now_ms, categories={"location": "Remote - US"}),
            dict(id="d", text="AI Engineer", workplaceType="remote", createdAt=now_ms - 5 * 86_400_000,
                 categories={"location": "Remote - US"}),
        ]

        def fake(url, payload=None):
            if "api.lever.co" in url:
                raise HTTPError(url, 404, "Not Found", None, None)
            return postings

        with patch.object(adapters, "_get_json", side_effect=fake):
            rows, err = adapters.process_board(window(), ("lever", "Acme", "acme"))
        self.assertIsNone(err)
        self.assertEqual([r["job_id"] for r in rows], ["a"])
        self.assertEqual(rows[0]["regions"], ["UK"])

    def test_rippling_groups_and_reads_detail(self):
        listing = [
            dict(uuid="u1", name="Senior Software Engineer", workLocation={"label": "New York, NY"}),
            dict(uuid="u1", name="Senior Software Engineer", workLocation={"label": "Remote (United States)"}),
            dict(uuid="u2", name="Account Executive", workLocation={"label": "Remote (United States)"}),
        ]
        detail = dict(uuid="u1", name="Senior Software Engineer", companyName="Acme Inc",
                      workLocations=["Remote (United States)"], createdOn=NOW_ISO,
                      description={"role": "<p>Build things</p>", "company": "About Acme"},
                      url="https://ats.rippling.com/acme/jobs/u1")
        calls = []

        def fake(url, payload=None):
            calls.append(url)
            return listing if url.endswith("/board/acme/jobs") else detail

        ctx = adapters.ScanContext(settings=window())
        with patch.object(adapters, "_get_json", side_effect=fake):
            rows, err = adapters.process_board(ctx, ("rippling", "acme", "acme"))
        self.assertIsNone(err)
        self.assertEqual(len(rows), 1)
        self.assertEqual(ctx.ats_name, "Acme Inc")  # display name is resolved by the runner
        self.assertEqual(len(calls), 2)  # list + one detail; non-software title never fetched

    def test_workable_global_feed_streaming(self):
        date = NOW.strftime("%a, %d %b %Y %H:%M:%S +0000")
        xml = (f"<source><job><title>Software Engineer</title><date>{date}</date><referencenumber>A1</referencenumber>"
               "<url>https://apply.workable.com/j/A1</url><company>Acme</company><city>London</city>"
               "<country>UK</country><remote>true</remote><description>&lt;p&gt;Hi&lt;/p&gt;</description></job></source>").encode()

        class Fake(io.BytesIO):
            pass

        with patch.object(adapters, "urlopen", return_value=Fake(xml)):
            rows = adapters.jobs_workable_global(window())
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["job_id"], "A1")
        self.assertEqual(rows[0]["company"], "Acme")

    def test_board_errors_are_contained(self):
        with patch.object(adapters, "_get_json", side_effect=RuntimeError("boom")):
            rows, err = adapters.process_board(window(), ("ashby", "A", "a"))
        self.assertEqual(rows, [])
        self.assertIn("unexpected RuntimeError", err)


class DetailSkippingTests(TestCase):
    """Known jobs and already-rejected ids never trigger a second detail call."""

    def setUp(self):
        self.listing = dict(jobs=[
            dict(id=1, title="Backend Engineer", location={"name": "Remote, US"}, absolute_url="https://x/1"),
            dict(id=2, title="Frontend Engineer", location={"name": "Remote, US"}, absolute_url="https://x/2"),
            dict(id=3, title="Platform Engineer", location={"name": "Remote, US"}, absolute_url="https://x/3"),
        ])
        self.details = {
            "1": dict(id=1, title="Backend Engineer", location={"name": "Remote, US"},
                      first_published=NOW_ISO, absolute_url="https://x/1", content="<p>Remote role</p>"),
            "3": dict(id=3, title="Platform Engineer", location={"name": "Remote, US"},
                      first_published=(NOW - timedelta(days=40)).isoformat(), absolute_url="https://x/3"),
        }
        self.calls = []

    def fake(self, url, payload=None):
        self.calls.append(url)
        if "/jobs/" in url:
            return self.details[url.split("/jobs/")[1].split("?")[0]]
        return self.listing

    def test_known_and_rejected_skip_detail(self):
        ctx = adapters.ScanContext(settings=window(), known={"2": "stored-2"})
        with patch.object(adapters, "_get_json", side_effect=self.fake):
            rows, err = adapters.process_board(ctx, ("greenhouse", "Acme", "acme"))
        self.assertIsNone(err)
        self.assertEqual([r["job_id"] for r in rows], ["1"])
        self.assertEqual(ctx.seen_known, {"stored-2"})
        self.assertEqual(ctx.new_rejected, {"3"})  # 40 days old: never fetch its detail again
        self.assertEqual(len(self.calls), 3)  # list + details for 1 and 3

        self.calls.clear()
        again = adapters.ScanContext(settings=window(), known={"1": "stored-1", "2": "stored-2"}, rejected={"3"})
        with patch.object(adapters, "_get_json", side_effect=self.fake):
            rows, err = adapters.process_board(again, ("greenhouse", "Acme", "acme"))
        self.assertEqual(rows, [])
        self.assertEqual(len(self.calls), 1)  # list only: zero detail calls
        self.assertEqual(again.details_skipped, 3)

    def test_context_proxies_settings(self):
        ctx = adapters.ScanContext(settings=Settings(roles="all"))
        self.assertEqual(ctx.roles, "all")
        self.assertEqual(ctx.workplace, "remote")


class StoreHelperTests(TestCase):
    def row(self, **kw):
        base = dict(platform="Breezy HR", board_slug="Acme", job_id="7", url="https://X.com/a/", company="Acme, Inc.",
                    title="Senior Engineer", posted_at=NOW)
        base.update(kw)
        return base

    def test_ids_are_stable_and_case_insensitive_on_board(self):
        self.assertEqual(job_id_for(self.row()), job_id_for(self.row(board_slug="acme")))
        self.assertEqual(len(job_id_for(self.row())), 32)

    def test_fingerprint_normalizes_company_and_title(self):
        self.assertEqual(fingerprint(self.row()), fingerprint(self.row(company="acme inc", title="senior  engineer")))
        self.assertNotEqual(fingerprint(self.row()), fingerprint(self.row(posted_at=NOW - timedelta(days=2))))

    def test_helpers(self):
        self.assertEqual(canonical_url("https://X.com/a/"), "https://x.com/a")
        self.assertEqual(platform_key("Breezy HR"), "breezy")
        self.assertEqual(platform_key("breezyhr"), "breezy")
        self.assertEqual(platform_key("SmartRecruiters"), "smartrecruiters")
