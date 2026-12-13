import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import feeds
import sources


URL = "https://example.org/feed"
XML = b"<rss><channel><item><title>Harbor</title></item></channel></rss>"


class Response(io.BytesIO):
    def __init__(self, data, length=None):
        super().__init__(data)
        self.headers = {} if length is None else {"Content-Length": str(length)}
        self.sizes = []

    def read(self, size=-1):
        self.sizes.append(size)
        return super().read(size)


class FeedCacheTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(feeds, "CACHE_DIR", str(self.folder)))
        self.open = self.enterContext(patch.object(feeds.urllib.request, "urlopen"))
        self.cache = Path(feeds._cache_path(URL))

    def test_exact_limit_and_reuse(self):
        self.open.return_value = Response(XML, len(XML))
        with patch.object(feeds, "MAX_FEED_BYTES", len(XML)):
            self.assertEqual(feeds.fetch_raw(URL), XML)
            self.assertEqual(self.open.return_value.sizes, [len(XML) + 1])
            self.assertEqual(feeds.fetch_raw(URL, max_age=900), XML)
        self.open.assert_called_once()

    def test_invalid_response_keeps_old_cache(self):
        self.cache.write_bytes(XML)
        bad = [Response(XML + b" "), Response(XML, len(XML) + 1),
               Response(b"<rss>"), Response(b"<html>busy</html>")]
        with patch.object(feeds, "MAX_FEED_BYTES", len(XML)):
            for response in bad:
                with self.subTest(response=response):
                    self.open.return_value = response
                    with self.assertRaises((ValueError, feeds.ET.ParseError)):
                        feeds.fetch_raw(URL)
                    self.assertEqual(self.cache.read_bytes(), XML)

    def test_partial_legacy_file_is_replaced_after_validation(self):
        self.cache.write_bytes(b"<rss>")
        self.open.return_value = Response(XML)
        self.assertEqual(feeds.fetch_raw(URL, max_age=900), XML)
        self.assertEqual(self.cache.read_bytes(), XML)
        self.open.assert_called_once()

    def test_failed_atomic_replace_preserves_old_bytes_and_removes_temporary_file(self):
        self.cache.write_bytes(XML)
        updated = XML.replace(b"Harbor", b"Update")
        self.open.return_value = Response(updated)

        def reject(src, dest):
            self.assertEqual(Path(dest).read_bytes(), XML)
            self.assertEqual(Path(src).read_bytes(), updated)
            self.assertEqual(Path(src).parent, Path(dest).parent)
            raise OSError("read-only cache")

        with patch.object(feeds.os, "replace", side_effect=reject) as replace:
            self.assertEqual(feeds.fetch_raw(URL), updated)
            replace.assert_called_once()
        self.assertEqual(list(self.folder.iterdir()), [self.cache])
        self.assertEqual(self.cache.read_bytes(), XML)

    def test_syndicated_json_takes_its_own_validation_path(self):
        stream = {"id": "feed/" + sources.POST_WORLD, "items": [
            {"title": "Article", "canonicalUrl": "https://www.washingtonpost.com/world/test/",
             "published": 1735689600000},
        ]}
        self.open.return_value = Response(json.dumps(stream).encode())
        self.assertIn(b"Article", feeds.syndicated_post(0))
        self.open.return_value = Response(b'{"id": "wrong", "items": []}')
        with self.assertRaises(ValueError):
            feeds.syndicated_post(0)
        self.assertIn(b"Article", feeds.syndicated_post(900))
        self.assertEqual(self.open.call_count, 2)

    def test_failed_source_does_not_suppress_the_next_source(self):
        a = {**sources.BY_ID["semafor"], "urls": [URL]}
        b = {**sources.BY_ID["wsj"], "urls": [URL + "2"]}
        self.open.side_effect = [Response(XML + b" "), Response(XML)]
        with patch.object(feeds, "MAX_FEED_BYTES", len(XML)):
            articles, report = feeds.fetch_all([a, b], workers=1, log=None)
        self.assertEqual([article["source_id"] for article in articles], ["wsj"])
        self.assertIn("size limit", report[0]["error"])
        self.assertIsNone(report[1]["error"])
