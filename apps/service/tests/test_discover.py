import json
from unittest import TestCase
from unittest.mock import patch

from collector import discover as discovery


class DirectoryTests(TestCase):
    def test_storesignal_all_expected_platforms(self):
        rows = discovery.parse_storesignal(
            "ats,slug,company_name,open_jobs\n"
            "greenhouse,stripe,Stripe,3\n"
            "smartrecruiters,BoschGroup,Bosch,4\n"
            "recruitee,bunq,Bunq,5\n"
            "workable,huggingface,HuggingFace,6\n")
        self.assertEqual(len(rows), 4)
        self.assertIn(('smartrecruiters', 'boschgroup'), rows)

    def test_riley_workday_triples_are_urls(self):
        rows = discovery.parse_riley(json.dumps(["nvidia|wd5|NVIDIAExternalCareerSite", "wd5|wd2|fake", "not-a-real-url"]), "workday")
        self.assertEqual(len(rows), 1)
        self.assertEqual(list(rows.values())[0][2], 'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite')

    def test_riley_bamboo_subdomains(self):
        rows = discovery.parse_riley(json.dumps(["acme", "example"]), "bamboohr")
        self.assertEqual(len(rows), 2)

    def test_openats_mixed_dict(self):
        rows = discovery.parse_openats(json.dumps({"breezy": ["startup", "studio"], "recruitee": ["agency"]}))
        self.assertEqual(len(rows), 3)
        self.assertIn(('breezy', 'startup'), rows)

    def test_real_openats_live_pairs(self):
        payload = {"as_of": "2026-09-03", "providers": {
            "breezy": {"live": [["samplecompany", 7], ["another", 2]]},
            "recruitee": {"live": [["recruit", 5]]},
            "teamtailor": {"live": [["skip", 7]]}}}
        rows = discovery.parse_openats(json.dumps(payload))
        self.assertEqual(len(rows), 3)
        self.assertIn(("breezy", "samplecompany"), rows)

    def test_discovery_sources_merged_with_failure_reporting(self):
        fixture = {
            'boards.csv': 'ats,slug,company_name\nsmartrecruiters,Example,Test Company\n',
            'workday_companies.json': '["example|wd5|Careers"]',
            'bamboohr_companies.json': '["staffing"]',
            'companies.json': '{"breezy":["startup"]}',
        }
        def fake_fetch(url):
            for needle, value in fixture.items():
                if url.endswith('/' + needle):
                    return value
            raise ValueError(url)
        with patch.dict(discovery.SOURCES, {k:'https://example.com/'+u.split('/')[-1] for k,u in discovery.SOURCES.items()}, clear=True):
            boards = discovery.build(fetcher=fake_fetch, extra_path=None, seed_paths=())
        self.assertEqual(len(boards), 4)

    def test_rippling_seed_rows_are_discovered(self):
        out = {}
        discovery.add(out, 'rippling', 'Acme', 'acme-careers')
        discovery.add(out, 'rippling', 'Bad', '../etc')
        self.assertEqual(list(out), [('rippling', 'acme-careers')])

    def test_bundled_seed_file_exists(self):
        self.assertTrue(discovery.SEED_DIR.joinpath('rippling_boards.csv').is_file())


class MergeWithPreviousTests(__import__("unittest").TestCase):
    def test_partial_refresh_keeps_previous_boards(self):
        import tempfile
        from pathlib import Path

        from collector.discover import merge_with_previous
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "boards.csv"
            path.write_text("platform,company,board_slug\nlever,Acme,acme\ngreenhouse,Beta,beta\n", encoding="utf-8")
            fresh = [("rippling", "Gamma", "gamma"), ("lever", "Acme Inc", "acme")]
            merged = merge_with_previous(fresh, ["lever: URLError"], path=path)
            self.assertEqual(sorted(b[2] for b in merged), ["acme", "beta", "gamma"])
            self.assertIn(("lever", "Acme Inc", "acme"), merged)  # fresh entry wins
            # All sources answered: the fresh list is used as is.
            self.assertEqual(merge_with_previous(fresh, [], path=path), fresh)
