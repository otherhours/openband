import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import build_static
import public_edition
import sources


class PublicEditionTests(unittest.TestCase):
    def test_hosted_build_uses_only_feed_metadata_and_never_old_edition_or_archive(self):
        rows = []
        for index, source in enumerate(sources.SOURCES[:2]):
            rows.append(dict(source, id=str(index), source=source["name"], source_id=source["id"],
                             url=f"https://example.org/news/{index}", title="New telescope sees two suns",
                             summary="Do not distribute", paragraphs=["Do not distribute"],
                             published=None, published_ts=None, text_url="https://archive.is/example"))
        articles = rows + [dict(rows[0], url="https://archive.ph/old")]
        story = dict(id="s123456789012", title=rows[0]["title"], title_source=rows[0]["source"],
                     articles=rows, framing=[{"article": rows[0]}], consensus={"text": "Do not distribute"},
                     blindspot=None, rank=2, outlet_count=2, summary="Do not distribute")
        issues = [dict(name="Field notes", topic="Science", status="feed",
                       issues=[dict(title="Issue one", url="https://example.org/1", published="",
                                    paragraphs=["Do not distribute"], links=[{"url": "https://archive.org/"}])])]
        with (
            TemporaryDirectory() as directory,
            patch.object(build_static.pipeline, "load", side_effect=AssertionError("old bundle")),
            patch.object(build_static.pipeline.article_text, "enrich", side_effect=AssertionError("archive")),
            patch.object(public_edition.feeds, "fetch_all", return_value=(articles, [])),
            patch.object(public_edition.analyze, "analyze", return_value=([story], {})) as analyze,
            patch.object(public_edition, "select_reads", return_value=rows),
            patch.object(public_edition.newsletters, "gather", return_value=issues),
            patch.object(public_edition.watch_feed, "get_watch", return_value={
                "channels": [], "videos": [], "stale_channels": []}),
            patch("sys.argv", ["build_static.py", "--edition-data", directory]),
        ):
            build_static.main()
            analyze.assert_called_once_with(rows)
            text = (Path(directory) / "edition.json").read_text()
            self.assertNotIn("Do not distribute", text)
            self.assertNotIn("archive.", text)
            self.assertNotIn("paragraphs", text)
            result = json.loads(text)
            self.assertIsNone(result["newsletters"][0]["issues"][0]["published"])
            self.assertEqual(result["reads"][0]["url"], rows[0]["url"])
            self.assertEqual(result["stories"][0]["articles"][0]["title"], rows[0]["title"])
            following_text = (Path(directory) / "following.json").read_text()
            self.assertNotIn("Do not distribute", following_text)
            self.assertNotIn("archive.", following_text)
            self.assertNotIn("paragraphs", following_text)
            following = json.loads(following_text)
            self.assertEqual(following["format"], "openband-following-v1")
            self.assertEqual(len(following["items"]), 2)

            # The downloadable MR artifact is a second publication surface.
            docs = Path(directory) / "preview"
            with patch.object(build_static, "DOCS", docs), patch("sys.argv", ["build_static.py", "--public"]):
                build_static.main()
            preview = (docs / build_static.export_standalone.EDITION).read_text()
            self.assertIn("New telescope sees two suns", preview)
            self.assertNotIn("Do not distribute", preview)
            self.assertNotIn("https://archive.is/example", preview)

    def test_invalid_links_are_not_candidates(self):
        for url in ("javascript:void(0)", "", "https://web.archive.org/web/123",
                    "https://a.archive.is./link", "https://user:pass@publisher.example/"):
            self.assertFalse(public_edition.publisher_url(url))

    def test_following_caps_per_source_dedupes_and_orders_newest_first(self):
        s1, s2 = sources.SOURCES[0], sources.SOURCES[1]
        articles = [
            dict(s1, id="a1", source=s1["name"], source_id=s1["id"], title="Older", url="https://example.org/1", published="2026-12-10T01:00:00+00:00"),
            dict(s1, id="a2", source=s1["name"], source_id=s1["id"], title="Newest", url="https://example.org/2", published="2026-12-12T01:00:00+00:00"),
            dict(s1, id="a3", source=s1["name"], source_id=s1["id"], title="newest", url="https://example.org/2-dup", published="2026-12-11T01:00:00+00:00"),
            dict(s2, id="b1", source=s2["name"], source_id=s2["id"], title="Other", url="https://example.org/3", published="2026-12-11T12:00:00+00:00"),
            dict(s2, id="b2", source=s2["name"], source_id=s2["id"], title="Bad", url="https://archive.is/bad", published="2026-12-13T01:00:00+00:00"),
        ]
        result = public_edition.following(articles, limit_per_source=1, generated="2026-12-12T02:00:00+00:00")
        self.assertEqual(result["format"], "openband-following-v1")
        self.assertEqual([item["id"] for item in result["items"]], ["a2", "b1"])
