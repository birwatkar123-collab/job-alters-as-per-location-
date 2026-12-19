import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from datetime import datetime, timedelta, timezone
from app import (Place, Store, filter_recent_postings, is_recent_posting,
                 matches_keywords, parse_timeline, search_links)

class TestSearchLinks(unittest.TestCase):
    def test_all_sources_and_encoding(self):
        links = search_links("Example Hospital & Clinic", "Muscat")
        self.assertEqual(len(links), 7)
        sources = {l["source"] for l in links}
        for s in ["Naukrigulf","Indeed","GulfTalent","Bayt","LinkedIn Jobs","Google Jobs"]:
            self.assertIn(s, sources)
        self.assertTrue(all(l["url"].startswith("https://") for l in links))
        self.assertTrue(any("Example+Hospital" in l["url"] for l in links))
    def test_keywords_embedded(self):
        links = search_links("Example Hospital", "Muscat", "physiotherapist")
        self.assertTrue(any("physiotherapist" in l["url"] for l in links))

class TestRecentPostings(unittest.TestCase):
    NOW = datetime(2026, 12, 19, tzinfo=timezone.utc)
    def test_within_30_days(self):
        self.assertTrue(is_recent_posting(self.NOW - timedelta(days=30), now=self.NOW))
        self.assertTrue(is_recent_posting("2026-12-01", now=self.NOW))
    def test_older_than_30_days_hidden(self):
        self.assertFalse(is_recent_posting(self.NOW - timedelta(days=31), now=self.NOW))
        self.assertFalse(is_recent_posting("2026-11-01", now=self.NOW))
    def test_undated_excluded(self):
        self.assertFalse(is_recent_posting(None, now=self.NOW))
        self.assertFalse(is_recent_posting("", now=self.NOW))
    def test_filter(self):
        items = [{"posted_at": "2026-12-10"}, {"posted_at": "2026-10-01"}, {}]
        self.assertEqual(filter_recent_postings(items, now=self.NOW), [items[0]])
    def test_search_links_date_limited(self):
        urls = [l["url"] for l in search_links("Example Hospital", "Muscat")]
        self.assertTrue(any("fromage=30" in u for u in urls))
        self.assertTrue(any("f_TPR=r2592000" in u for u in urls))
        self.assertTrue(any("tbs=qdr:m" in u for u in urls))

class TestKeywords(unittest.TestCase):
    def test_blank_matches_all(self):
        self.assertTrue(matches_keywords("Anything", ""))
    def test_keyword_filter(self):
        self.assertTrue(matches_keywords("Physiotherapist role", "physiotherapist, rehab"))
        self.assertFalse(matches_keywords("Barista role", "physiotherapist"))

class TestStore(unittest.TestCase):
    def setUp(self): self.store = Store(":memory:")
    def tearDown(self): self.store.close()
    def test_checkin_and_dedup(self):
        a = self.store.check_in(Place("Example Mall","Mall","Muscat"))
        self.assertEqual(len(a), 7)
        self.assertEqual(len(self.store.check_in(Place("Example Mall","Mall","Muscat"))), 0)
        self.assertEqual(len(self.store.list_alerts()), 7)
    def test_status_flow(self):
        a = self.store.check_in(Place("Example Hospital","Hospital","Muscat"))[0]
        self.assertTrue(self.store.set_status(a.id, "saved"))
        self.assertTrue(self.store.set_status(a.id, "applied"))
        self.assertEqual(len(self.store.list_alerts("applied")), 1)
        with self.assertRaises(ValueError):
            self.store.set_status(a.id, "bogus")

class TestTimeline(unittest.TestCase):
    def test_timeline_objects(self):
        data = {"timelineObjects":[{"placeVisit":{"location":
            {"name":"Example Mall","latitudeE7":235880000,"longitudeE7":584050000}}}]}
        places = parse_timeline(data)
        self.assertEqual([p.name for p in places], ["Example Mall"])
        self.assertAlmostEqual(places[0].latitude, 23.588, places=3)
    def test_semantic_segments(self):
        data = {"semanticSegments":[{"visit":{"topCandidate":
            {"placeName":"Example Hospital","placeLocation":{"latLng":"23.6, 58.4"}}}}]}
        places = parse_timeline(data)
        self.assertEqual(places[0].name, "Example Hospital")
        self.assertAlmostEqual(places[0].longitude, 58.4)
    def test_garbage_is_safe(self):
        self.assertEqual(parse_timeline({"x": 1}), [])
        self.assertEqual(parse_timeline([]), [])

if __name__ == "__main__":
    unittest.main()
