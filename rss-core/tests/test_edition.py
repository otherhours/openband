import json
import os
import pathlib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import edition
import feeds
import server
import sources


class EditionAndServerTests(unittest.TestCase):
    def test_build_clusters_and_writes_edition_atomically(self):
        s1 = sources.S("alpha", "Alpha News", "https://alpha.example/rss", -1, "high", "Alpha Co", "US")
        s2 = sources.S("beta", "Beta News", "https://beta.example/rss", 1, "high", "Beta Co", "UK")
        rss1 = b"""<rss><channel><item><title>Harbor bridge reopens after major repairs</title>
        <link>https://alpha.example/1</link><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>"""
        rss2 = b"""<rss><channel><item><title>Major repairs completed as harbor bridge reopens</title>
        <link>https://beta.example/1</link><pubDate>Mon, 21 Dec 2026 11:00:00 GMT</pubDate></item></channel></rss>"""

        def fake_fetch(url, max_age=0):
            return rss1 if "alpha" in url else rss2

        with tempfile.TemporaryDirectory() as tmpdir, \
                patch.object(feeds, "DATA_DIR", tmpdir), \
                patch.object(edition, "OUT", os.path.join(tmpdir, "edition.json")), \
                patch.object(feeds, "fetch_raw", side_effect=fake_fetch):
            payload = edition.build(source_list=[s1, s2], log=None)
            self.assertEqual(payload["meta"]["article_count"], 2)
            self.assertEqual(payload["meta"]["story_count"], 1)
            self.assertEqual(payload["stories"][0]["outlet_count"], 2)
            loaded = edition.load()
            self.assertEqual(loaded["stories"][0]["id"], payload["stories"][0]["id"])

    def test_server_exposes_core_endpoints_and_blocks_traversal(self):
        story = {
            "id": "s123456789abc",
            "title": "Harbor bridge reopens",
            "title_source": "Alpha News",
            "summary": "Traffic resumes.",
            "outlet_count": 2,
            "article_count": 2,
            "bar": {"left": 0, "lean_left": 1, "center": 0, "lean_right": 1, "right": 0, "unrated": 0},
            "shares": {"left": 0, "lean_left": 0.5, "center": 0, "lean_right": 0.5, "right": 0, "unrated": 0},
            "camp_counts": {"left": 1, "right": 1},
            "camp_rates": {"left": 1.0, "center": None, "right": 1.0},
            "skew": 0.0,
            "blindspot": None,
            "factuality": 1.0,
            "owner_top": "Alpha Co",
            "owner_top_count": 1,
            "owner_concentration": 0.5,
            "owner_flag": False,
            "owners": [["Alpha Co", 1], ["Beta Co", 1]],
            "countries": ["UK", "US"],
            "first_published": "2026-12-21T10:00:00+00:00",
            "last_published": "2026-12-21T11:00:00+00:00",
            "first_outlet": "Alpha News",
            "rank": 2.0,
            "framing": [],
            "articles": [{"id": "a1", "source_id": "alpha", "title": "Harbor bridge reopens", "source": "Alpha News", "url": "https://alpha.example/1", "lean_slug": "lean_left", "lean_label": "Lean Left"}],
        }
        fake_data = {
            "meta": {"generated": "2026-12-21T12:00:00+00:00", "article_count": 2, "story_count": 1, "source_count": 1, "sources_ok": 1, "sources_failed": [], "pools": {"left": 1, "center": 0, "right": 1}, "bar": story["bar"], "blindspots": {"left": 0, "right": 0}, "top_owners": [["Alpha Co", 1]], "top_countries": [["US", 1]]},
            "stories": [story],
            "sources": [sources.S("alpha", "Alpha News", "https://alpha.example/rss", -1, "high", "Alpha Co", "US")],
            "report": [{"source_id": "alpha", "count": 1, "feeds_ok": 1, "feeds": 1, "error": None}],
        }
        with patch.dict(server._state, {"data": fake_data, "refreshing": False, "error": None, "last_run": 1e12}):
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/") as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertIn(b"<title>Openband</title>", resp.read())
                for path in ("/api/status", "/api/stories", "/api/story/s123456789abc", "/api/coverage", "/api/matrix", "/api/sources"):
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}") as resp:
                        self.assertEqual(resp.status, 200)
                        json.loads(resp.read())
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/../rss-core/server.py")
                self.assertEqual(ctx.exception.code, 404)
                ctx.exception.close()
            finally:
                httpd.shutdown()
                httpd.server_close()
