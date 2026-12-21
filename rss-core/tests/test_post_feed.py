import json
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import feeds
import sources


class PostFeedTests(unittest.TestCase):
    def test_syndicated_copy_preserves_publisher_links_and_dates(self):
        article = {
            "canonicalUrl": "https://www.washingtonpost.com/world/example/",
            "title": "World briefing",
            "published": 1735689600000,
            "summary": {"content": "<p>Publisher’s excerpt.</p>"},
        }
        stream = {
            "id": "feed/" + sources.POST_WORLD,
            "items": [article, {**article, "canonicalUrl": "https://example.com/unrelated"}],
        }
        post = {**sources.BY_ID["wapo"], "urls": [sources.POST_WORLD]}
        with patch.object(feeds, "fetch_raw", side_effect=[TimeoutError(), json.dumps(stream)]):
            articles, report = feeds.fetch_all([post], log=None)
        self.assertEqual(len(articles), 1)
        self.assertEqual(articles[0]["url"], article["canonicalUrl"])
        self.assertEqual(articles[0]["published"], "2025-01-01T00:00:00+00:00")
        self.assertEqual(articles[0]["summary"], "Publisher’s excerpt.")
        self.assertIsNone(report[0]["error"])

    def test_rejects_mismatched_stream(self):
        with patch.object(feeds, "fetch_raw", return_value='{"id":"another feed","items":[]}'):
            with self.assertRaisesRegex(ValueError, "unexpected syndicated Post feed"):
                feeds.syndicated_post(0)
