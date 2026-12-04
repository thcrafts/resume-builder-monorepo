from datetime import datetime, timedelta
from unittest import TestCase

from collector.compat import UTC
from collector.config import Settings
from collector.filters import html_to_text, in_window, parse_posting_date, regions, remote_ok, role_ok


class RegionTests(TestCase):
    def test_worldwide_wins_over_country_hints(self):
        # Regression: the original collector labelled this "UK".
        self.assertEqual(regions(["London, UK | Remote - Worldwide"], ""), ["Worldwide"])
        self.assertEqual(regions(["Remote — Worldwide"], ""), ["Worldwide"])
        self.assertEqual(regions(["Anywhere"], ""), ["Worldwide"])
        self.assertEqual(regions(["Remote"], "This role is fully remote worldwide."), ["Worldwide"])

    def test_anywhere_in_a_country_is_not_worldwide(self):
        self.assertEqual(regions(["Remote - Anywhere in the US"], ""), ["US"])

    def test_country_regions(self):
        self.assertEqual(regions(["Remote - United States"], ""), ["US"])
        self.assertEqual(regions(["London, United Kingdom"], ""), ["UK"])
        self.assertEqual(regions(["Remote (Germany)"], ""), ["Europe"])
        self.assertEqual(regions(["Toronto, Canada"], ""), ["Americas"])
        self.assertEqual(regions(["Remote - LATAM"], ""), ["LATAM"])
        self.assertEqual(regions(["Bengaluru, India"], ""), ["APAC"])
        self.assertEqual(regions(["Remote - US | Remote - UK"], ""), ["US", "UK"])

    def test_emea(self):
        # EMEA-wide postings are open to Europe too; badge (first tag) reads EMEA.
        self.assertEqual(regions(["EMEA"], ""), ["EMEA", "Europe"])
        self.assertEqual(regions(["Remote - EMEA"], ""), ["EMEA", "Europe"])
        self.assertEqual(regions(["Europe, Middle East & Africa"], ""), ["EMEA", "Europe"])
        self.assertEqual(regions(["Remote"], "This role is remote within EMEA."), ["EMEA", "Europe"])
        # Middle East and Africa are EMEA, not Europe.
        for loc in ("Dubai, United Arab Emirates", "Tel Aviv, Israel", "Riyadh, Saudi Arabia", "Lagos, Nigeria",
                    "Nairobi, Kenya", "Cape Town, South Africa", "İstanbul, Türkiye", "Cairo, Egypt",
                    "Remote - Middle East", "Remote (MENA)", "Remote - Africa"):
            self.assertEqual(regions([loc], ""), ["EMEA"], loc)
        # Europe-only stays Europe; "Anywhere in EMEA" is not worldwide.
        self.assertEqual(regions(["Berlin, Germany"], ""), ["Europe"])
        self.assertEqual(regions(["Remote - Anywhere in EMEA"], ""), ["EMEA", "Europe"])
        self.assertEqual(regions(["London, UK | Dubai, UAE"], ""), ["UK", "EMEA"])

    def test_emea_lookalikes_stay_out(self):
        self.assertEqual(regions(["South Jordan, UT"], ""), ["Unspecified"])
        self.assertEqual(regions(["Lagos, Portugal"], ""), ["Europe"])
        self.assertEqual(regions(["Romania"], ""), ["Europe"])
        self.assertEqual(regions(["Remote"], "Mena is our office manager"), ["Unspecified"])

    def test_unspecified(self):
        self.assertEqual(regions(["Remote"], "Great benefits"), ["Unspecified"])

    def test_description_us_phrase(self):
        self.assertEqual(regions(["Remote"], "This is a remote within the United States position"), ["US"])


class RoleRemoteTests(TestCase):
    def test_roles(self):
        s = Settings()
        for title in ("Senior Software Engineer", "AI Engineer", "Full-Stack Engineer", "MLOps Engineer",
                      "Prompt Engineer", "Data Scientist"):
            self.assertTrue(role_ok(title, s), title)
        for title in ("Marketing Manager", "Account Executive", "Mechanical Engineer", "Sales Engineer"):
            self.assertFalse(role_ok(title, s), title)
        self.assertTrue(role_ok("Marketing Manager", Settings(roles="all")))

    def test_remote(self):
        self.assertTrue(remote_ok("Engineer", "Remote - US"))
        self.assertFalse(remote_ok("Engineer", "Hybrid - London"))
        self.assertFalse(remote_ok("Engineer", "Remote - US", structured="hybrid"))
        self.assertTrue(remote_ok("Engineer", "Berlin", structured="remote"))
        self.assertTrue(remote_ok("Engineer", "Berlin", "This role is remote and async"))
        self.assertFalse(remote_ok("Engineer", "Berlin", "Benefits: remote Fridays" + " x" * 2000))
        self.assertTrue(remote_ok("Engineer", "Berlin", settings=Settings(workplace="any")))
        # Regression: Breezy flagged remote, but the posting says hybrid.
        self.assertFalse(remote_ok("Engineer", "Halifax", "Senior Platform Engineer Location: Halifax / hybrid", structured=True))
        self.assertTrue(remote_ok("Engineer", "Remote", "We are not a hybrid company; fully remote."))


class DateTests(TestCase):
    def test_date_only_pinned_to_noon_utc(self):
        dt, precision = parse_posting_date("2026-11-20")
        self.assertEqual(precision, "date")
        self.assertEqual(dt, datetime(2026, 11, 20, 12, tzinfo=UTC))

    def test_naive_and_garbage_are_unknown(self):
        self.assertIsNone(parse_posting_date("2026-11-20T17:00:00"))
        self.assertIsNone(parse_posting_date("yesterday"))
        self.assertIsNone(parse_posting_date(None))

    def test_rfc2822_and_utc_suffix(self):
        self.assertEqual(parse_posting_date("Fri, 20 Nov 2026 08:00:00 GMT")[0].hour, 8)
        self.assertEqual(parse_posting_date("2026-11-20 08:00:00 UTC")[0].hour, 8)

    def test_window(self):
        now = datetime.now(UTC)
        s = Settings(since=now - timedelta(days=3))
        self.assertTrue(in_window(now - timedelta(days=1), "timestamp", s))
        self.assertFalse(in_window(now - timedelta(days=4), "timestamp", s))
        self.assertTrue(in_window(now, "timestamp", Settings()))


class TextTests(TestCase):
    def test_html_to_text_keeps_structure(self):
        text = html_to_text("<h2>About</h2><p>We build&nbsp;things.</p><ul><li>Python</li><li>Go</li></ul>")
        self.assertIn("About", text)
        self.assertIn("- Python\n- Go", text)
        self.assertNotIn("<", text)

    def test_greenhouse_escaped_html(self):
        self.assertEqual(html_to_text("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;"), "Hello & welcome")

    def test_scripts_removed_and_capped(self):
        self.assertEqual(html_to_text("<script>alert(1)</script><p>ok</p>"), "ok")
        self.assertEqual(len(html_to_text("a" * 50_000)), 40_000)


class Py310IsoTests(TestCase):
    def test_odd_fractions_and_offsets_parse(self):
        for value in ("2026-11-20T08:00:00.9Z", "2026-11-20T08:00:00.1234567+00:00", "2026-11-20T08:00:00+0000"):
            with self.subTest(value=value):
                self.assertEqual(parse_posting_date(value)[0].hour, 8)


class CleanUrlTests(TestCase):
    def test_drops_time_valued_params_only(self):
        from collector.filters import clean_url
        now = int(datetime.now(UTC).timestamp())
        cases = {
            f"https://x.com/jobs/1?t={now}": "https://x.com/jobs/1",
            f"https://x.com/jobs/1?ts={now * 1000}&ref=abc": "https://x.com/jobs/1?ref=abc",
            "https://x.com/jobs/1?_=17&gh_jid=99": "https://x.com/jobs/1?gh_jid=99",
            "https://x.com/jobs/1?date=2026-11-26&page=2": "https://x.com/jobs/1?page=2",
            f"https://x.com/jobs?gh_jid=8959715002&cachebuster={now}#apply": "https://x.com/jobs?gh_jid=8959715002#apply",
            "https://x.com/jobs?at=2026-11-26T08:00:00Z": "https://x.com/jobs",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(clean_url(raw), expected)
                self.assertEqual(clean_url(expected), expected)  # idempotent

    def test_keeps_ids_even_when_they_look_like_epochs(self):
        from collector.filters import clean_url
        now = int(datetime.now(UTC).timestamp())
        for url in (f"https://x.com/jobs?gh_jid={now}", f"https://x.com/job?id={now}&job={now}",
                    "https://jobs.innovecs.com/vacancies?gh_jid=8959715002", "https://x.com/jobs/1"):
            with self.subTest(url=url):
                self.assertEqual(clean_url(url), url)
