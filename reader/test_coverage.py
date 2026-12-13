import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import article_text


class CoverageTests(unittest.TestCase):
    def test_work_outcomes_are_independent_of_available_text(self):
        with TemporaryDirectory() as directory:
            cache = Path(directory) / "text.json"
            a = {"title": "Lead", "source": "A", "url": "https://example.org/a"}
            b = {"title": "Later", "source": "B", "url": "https://example.org/b",
                 "paragraphs": ["A feed paragraph."]}
            c = {"title": "No text", "source": "C", "url": "https://example.org/c"}
            story = {"title": a["title"], "title_source": a["source"], "articles": [a, b, c]}
            result = {"paragraphs": ["Publisher text."], "text_source": "publisher", "text_url": a["url"]}
            def batch(targets):
                self.assertEqual([row["url"] for row in targets], [a["url"], b["url"], c["url"]])
                return {a["url"]: result, c["url"]: None}
            stats = article_text.enrich([story], [dict(a), dict(b), dict(c)], lambda _: None, batch, cache)
            self.assertEqual(stats["outcomes"], {"cached": 0, "refreshed": 1, "deferred": 1, "no_new_body": 1})
            self.assertEqual(sum(stats["outcomes"].values()), stats["urls"])
            self.assertEqual(stats["leads"], {"total": 1, "with_text": 1})
            self.assertEqual(stats["reads"], {"total": 3, "with_text": 2})
            self.assertEqual([stats[key] for key in ("feed_fallback", "unavailable", "publisher")], [1, 1, 1])
            self.assertNotIn(b["url"], json.loads(cache.read_text()))

    def test_outage_preserves_text_and_last_success_without_increasing_request_rate(self):
        with TemporaryDirectory() as directory:
            cache = Path(directory) / "text.json"
            url = "https://example.org/current"
            body = {"paragraphs": ["Kept."], "text_source": "publisher", "text_url": url}
            def run(now, callback):
                with patch.object(article_text.time, "time", return_value=now):
                    return article_text.enrich([], [{"url": url, "title": "Test"}], lambda _: None, callback, cache)
            run(100, lambda _: {url: body})
            failure = run(90000, lambda _: {url: None})
            self.assertEqual(failure["retained_after_miss"], 1)
            self.assertEqual(failure["reads"]["with_text"], 1)
            entry = json.loads(cache.read_text())[url]
            self.assertEqual(entry["checked"], 90000)
            self.assertEqual(entry["last_success"], 100)
            hit = run(90001, lambda _: self.fail("unexpected request"))
            self.assertEqual(hit["outcomes"]["cached"], 1)
            self.assertEqual(hit["retained_after_miss"], 0)
            run(180000, lambda _: {url: body})
            self.assertEqual(json.loads(cache.read_text())[url]["last_success"], 180000)
