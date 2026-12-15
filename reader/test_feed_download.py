import gzip
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import feeds
import newsletters
import sources


RSS = b"""<rss><channel><item><title>Harbor bridge reopens</title>
<link>https://example.org/bridge</link></item></channel></rss>"""
URL = "https://example.org/feed"


class FeedDownloadTests(unittest.TestCase):
    def test_gzip_from_network_and_old_cache_reaches_article_parser(self):
        compressed = gzip.compress(RSS)
        source = dict(sources.BY_ID["independent"], urls=[URL])
        with tempfile.TemporaryDirectory() as directory, patch.object(feeds, "CACHE_DIR", directory), \
                patch.object(feeds.urllib.request, "urlopen", return_value=BytesIO(compressed)) as fetch:
            articles, report = feeds.fetch_all([source], log=None)
            self.assertEqual(report[0]["feeds_ok"], 1)
            self.assertEqual(articles[0]["url"], "https://example.org/bridge")
            self.assertEqual(feeds.fetch_raw(URL, max_age=60), RSS)
            Path(feeds._cache_path(URL)).write_bytes(compressed)
            self.assertEqual(feeds.fetch_raw(URL, max_age=60), RSS)
            fetch.assert_called_once()

    def test_content_limits_apply_before_and_after_expansion(self):
        for data in (b"x" * 1025, gzip.compress(b"x" * 1025)):
            with self.assertRaisesRegex(ValueError, "size limit"):
                feeds.read_feed(BytesIO(data), 1024)
        self.assertEqual(feeds.read_feed(BytesIO(RSS), len(RSS)), RSS)

    def test_incomplete_gzip_is_not_saved(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(feeds, "CACHE_DIR", directory), \
                patch.object(feeds.urllib.request, "urlopen", return_value=BytesIO(gzip.compress(RSS)[:-6])):
            with self.assertRaises(ValueError):
                feeds.fetch_raw(URL)
            self.assertFalse(Path(feeds._cache_path(URL)).exists())

    def test_newsletters_decode_gzip_before_extracting_issues(self):
        with patch.object(newsletters, "urlopen", return_value=BytesIO(gzip.compress(RSS))):
            self.assertEqual(newsletters.download(URL), RSS)
