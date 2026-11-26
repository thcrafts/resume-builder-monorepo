from datetime import datetime, timedelta
from unittest import TestCase

from collector.company_names import CompanyNames, hiring_org_from_html, is_slug_like, prettify_slug
from collector.compat import UTC


class PrettifyTests(TestCase):
    def test_examples(self):
        cases = {
            "3y-health": "3Y Health",
            "activate-group-limited": "Activate Group Ltd",
            "15-lightyears-careers": "15 Lightyears",
            "acme_inc": "Acme Inc.",
            "ai-labs-io": "AI Labs IO",
            "1password": "1Password",
            "web3-studio": "Web3 Studio",
            "tcs": "TCS",
            "stripe": "Stripe",
            "foo-gmbh": "Foo GmbH",
            "acme-jobs-careers": "Acme",
            "jobs": "Jobs",
        }
        for slug, expected in cases.items():
            with self.subTest(slug=slug):
                self.assertEqual(prettify_slug(slug), expected)

    def test_no_dashes_and_urls_untouched(self):
        self.assertNotIn("-", prettify_slug("a-b-c-d"))
        url = "https://acme.wd5.myworkdayjobs.com/External"
        self.assertEqual(prettify_slug(url), url)

    def test_slug_like(self):
        self.assertTrue(is_slug_like("3y-health"))
        self.assertFalse(is_slug_like("3Y Health"))
        self.assertFalse(is_slug_like("Stripe"))


class JsonLdTests(TestCase):
    def test_reads_hiring_org_including_graph(self):
        page = ('<script type="application/ld+json">{"@graph":[{"@type":"Organization"},'
                '{"@type":"JobPosting","hiringOrganization":{"name":"3Y Health &amp; Co"}}]}</script>')
        self.assertEqual(hiring_org_from_html(page), "3Y Health & Co")

    def test_malformed_or_missing(self):
        self.assertIsNone(hiring_org_from_html('<script type="application/ld+json">{bad</script>'))
        self.assertIsNone(hiring_org_from_html("<html></html>"))


class FakeCollection:
    def __init__(self, docs=()):
        self.docs = {d["_id"]: d for d in docs}

    def find(self, *_a, **_k):
        return list(self.docs.values())

    def update_one(self, query, update, upsert=False):
        self.docs[query["_id"]] = {**self.docs.get(query["_id"], {}), **update["$set"]}


class ResolverTests(TestCase):
    def test_priority_ats_then_directory_then_jsonld_then_heuristic(self):
        pages = []
        names = CompanyNames(FakeCollection(), fetch_html=lambda url: pages.append(url) or
                             '<script type="application/ld+json">{"@type":"JobPosting","hiringOrganization":"3Y Health"}</script>')
        self.assertEqual(names.resolve("lever", "a", ats_name="Acme Inc"), ("Acme Inc", "ats"))
        self.assertEqual(names.resolve("lever", "b", directory_name="Bravo"), ("Bravo", "directory"))
        self.assertEqual(names.resolve("ashby", "3y-health", directory_name="3y-health", sample_url="https://p"),
                         ("3Y Health", "jsonld"))
        self.assertEqual(names.resolve("ashby", "zed-ai", allow_network=False), ("Zed AI", "heuristic"))
        self.assertEqual(pages, ["https://p"])

    def test_cache_avoids_network_and_ats_upgrades_heuristic(self):
        fetched = []
        coll = FakeCollection()
        names = CompanyNames(coll, fetch_html=lambda url: fetched.append(url) or "")
        self.assertEqual(names.resolve("lever", "acme-co", sample_url="https://p")[1], "heuristic")
        names.resolve("lever", "acme-co", sample_url="https://p")
        self.assertEqual(len(fetched), 1)  # heuristic cached for 30 days
        self.assertEqual(names.resolve("lever", "acme-co", ats_name="ACME Co"), ("ACME Co", "ats"))
        self.assertEqual(coll.docs["lever|acme-co"]["source"], "ats")

    def test_stale_heuristic_is_retried(self):
        old = datetime.now(UTC) - timedelta(days=31)
        coll = FakeCollection([{"_id": "lever|x-y", "name": "X Y", "source": "heuristic", "resolvedAt": old}])
        names = CompanyNames(coll, fetch_json=None,
                             fetch_html=lambda url: '<script type="application/ld+json">'
                                                    '{"@type":"JobPosting","hiringOrganization":{"name":"XY Labs"}}</script>')
        self.assertEqual(names.resolve("lever", "x-y", sample_url="https://p"), ("XY Labs", "jsonld"))

    def test_greenhouse_board_meta(self):
        names = CompanyNames(None, fetch_json=lambda url: {"name": "GitLab"})
        self.assertEqual(names.resolve("greenhouse", "gitlab"), ("GitLab", "ats"))
