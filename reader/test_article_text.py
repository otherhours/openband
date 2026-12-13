import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import article_text
import build_static
import pipeline


class EditionTextTests(unittest.TestCase):
    def test_indexed_bodies_reach_published_stories_and_reads_and_are_reused(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            url = "https://www.upi.com/report/"
            lead = {"url": url, "title": "Court hears arguments", "source": "UPI", "id": "lead"}
            fallback = {"url": url + "other", "title": "Another report", "source": "Other",
                        "paragraphs": ["Text from the feed."]}
            story = {"id": "se8903e80312a", "title": lead["title"], "title_source": "UPI",
                     "articles": [fallback, lead], "rank": 10}
            reads = [dict(lead)]
            paragraphs = ["The first paragraph.", "The closing paragraph."]
            def fetch(targets):
                self.assertEqual([t["url"] for t in targets], [url, fallback["url"]])
                return {url: {"paragraphs": paragraphs, "text_source": "Wayback Machine",
                              "text_url": "https://web.archive.org/web/20261209120000/" + url},
                        fallback["url"]: None}

            def enrich(stories, reads, log):
                return article_text.enrich(stories, reads, log, fetch, root / "cache")

            meta = {"article_count": 2, "story_count": 1, "sources_ok": 2, "source_count": 2,
                    "blindspots": {"left": 0, "right": 0}}
            issues = [{"name": "Test letter", "status": "feed",
                       "issues": [{"title": "Test issue", "url": "https://example.org/issue"}]}]
            with (patch.object(pipeline.newsletters, "gather", return_value=issues) as gather,
                  patch.object(pipeline.feeds, "fetch_all", return_value=([lead, fallback], [])),
                  patch.object(pipeline.analyze, "analyze", return_value=([story], {})),
                  patch.object(pipeline.analyze, "overview", return_value=meta),
                  patch.object(pipeline, "select_reads", return_value=reads),
                  patch.object(pipeline, "add_pinned"),
                  patch.object(pipeline.llm_summary, "apply", return_value={"written": 0, "cached": 0}),
                  patch.object(pipeline, "DATA", folder), patch.object(pipeline, "OUT", str(root / "stories.json")),
                  patch.object(pipeline, "article_text") as worker):
                worker.enrich.side_effect = enrich
                pipeline.run(log=lambda _: None)
            bundle = build_static.build(json.loads((root / "stories.json").read_text()))
            gather.assert_called_once()
            self.assertEqual(bundle["newsletters"], issues)
            for article in (bundle["stories"][0]["articles"][1], bundle["reads"][0]):
                self.assertEqual(article["paragraphs"], paragraphs)
                self.assertEqual(article["text_source"], "Wayback Machine")
            self.assertEqual(fallback["text_source"], "feed")
            article_text.enrich([story], reads, lambda _: None, lambda _: self.fail("refetched"), root / "cache")

    def test_skipped_work_is_retried_and_a_failed_refresh_keeps_existing_text(self):
        with TemporaryDirectory() as folder:
            cache = Path(folder) / "cache"
            article = {"title": "A report", "url": "https://example.org/a"}
            def enrich(fetch):
                return article_text.enrich([], [dict(article)], lambda _: None, fetch, cache)
            self.assertEqual(enrich(lambda _: {})["deferred"], 1)
            body = {"paragraphs": ["Readable text"], "text_source": "publisher", "text_url": article["url"]}
            self.assertEqual(enrich(lambda _: {article["url"]: body})["publisher"], 1)
            with patch.object(article_text.time, "time", return_value=10**12):
                self.assertEqual(enrich(lambda _: {article["url"]: None})["publisher"], 1)
