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

    def test_additional_links_include_full_pool_deduplicated_and_metadata_only(self):
        def item(i, source="local"):
            return dict(id=str(i), source_id=source, source=source, title=f"Local event {i}",
                        published=f"2026-12-{i:02d}", url=f"https://example.org/{i}",
                        summary="private", paragraphs=["private"], owner="private")
        rows = [item(i) for i in range(1, 12)]
        rows += [item(12, "wsj"), item(13, "regional"), dict(item(14), published=None),
                 dict(item(15), title="LOCAL EVENT 13"), dict(item(16), url=item(13)["url"])]
        links = public_edition.individual_links(rows, [{"articles": [item(11)]}], [item(10)])
        self.assertEqual([a["id"] for a in links], ["16", "15", "12", "9", "8", "7", "6", "5", "4", "3", "2", "1", "14"])
        self.assertNotIn("private", json.dumps(links))
        many = [item(i) for i in range(500)]
        self.assertEqual(len(public_edition.individual_links(many, [], [])), 500)

    def test_only_fixed_labels_can_cross_from_feed_descriptions(self):
        item = {"title": "Hydration mystery", "summary": "Secret: Logan Paul and PRIME Hydration."}
        projected = public_edition.headline(item)
        self.assertEqual(projected["tags"], ["Prime Energy", "Logan Paul"])
        self.assertNotIn("Secret", json.dumps(projected))
        self.assertNotIn("tags", public_edition.headline(dict(item, summary="Amazon Prime Day")))
        channel = "UC" + "A" * 22
        feed = f"""<feed xmlns="http://www.w3.org/2005/Atom"
          xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
          <title>Test</title><yt:channelId>{channel}</yt:channelId>
          <entry><yt:videoId>Ab12Cd34Ef6</yt:videoId><title>Hydration mystery</title>
          <published>2026-12-14T12:00:00Z</published>
          <media:group><media:content duration="1800"/><media:description>Secret PRIME Hydration</media:description></media:group>
          </entry></feed>"""
        parsed = public_edition.watch_feed.parse_feed(feed.encode(), channel)
        self.assertEqual(parsed["videos"][0]["duration_seconds"], 1800)
        self.assertEqual(parsed["videos"][0]["tags"], ["Prime Energy"])
        self.assertNotIn("Secret", json.dumps(parsed))

    def test_labels_stop_at_public_description_and_count_limits(self):
        def project(summary):
            return public_edition.headline({"title": "Unidentified product", "summary": summary})

        label = "Prime Energy"
        prefix = "x" * (1500 - len(label) - 1) + " "
        self.assertEqual(project(prefix + label)["tags"], [label, "Energy drinks"])
        self.assertNotIn("tags", project("x" + prefix + label))
        many = project("NASA Wimbledon Bitcoin Ethereum ChatGPT Logan Paul KSI Jake Paul "
                       "Elon Musk Taylor Swift MrBeast Google Microsoft Cloudflare")
        self.assertEqual(len(many["tags"]), 12)
        self.assertEqual(len(set(many["tags"])), 12)
        self.assertEqual(set(many), {"title", "tags"})
