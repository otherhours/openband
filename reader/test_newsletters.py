import tempfile
import unittest
from pathlib import Path

import feeds
import newsletters


RSS = b"""<rss><channel><item><title>Old issue</title><link>https://example.org/old</link>
<pubDate>Thu, 3 Dec 2026 12:00:00 GMT</pubDate></item>
<item><title>Issue two</title><link>https://example.org/two</link>
<pubDate>Thu, 10 Dec 2026 12:00:00 GMT</pubDate>
<description><![CDATA[<p>See <a href="/tools"><em>the tools</em></a>.</p>
<p>Second paragraph.</p><img src="/pixel"><script>hidden()</script>
<a href="javascript:void(0)">Invalid</a>]]></description></item>
<item><title>Duplicate</title><link>https://example.org/two</link></item>
<item><title>Invalid</title><link>file:///private</link></item></channel></rss>"""


class NewslettersTest(unittest.TestCase):
    def test_rss_issues_keep_readable_text_and_links(self):
        rows = feeds.newsletter_issues(RSS)
        self.assertEqual([r["title"] for r in rows], ["Issue two", "Old issue"])
        self.assertEqual(rows[0]["paragraphs"][:2], ["See the tools.", "Second paragraph."])
        self.assertNotIn("hidden()", " ".join(rows[0]["paragraphs"]))
        self.assertEqual(rows[0]["links"], [{"url": "https://example.org/tools", "label": "the tools"}])
        self.assertEqual(feeds.newsletter_issues(RSS, 1), rows[:1])

    def test_atom_issues_prefer_content_and_resolve_alternate_url(self):
        xml = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Notes</title>
        <link rel="self" href="https://example.org/feed"/><link rel="alternate" href="https://example.org/notes"/>
        <content type="html">&lt;p&gt;Full issue.&lt;/p&gt;</content></entry></feed>"""
        issue, = feeds.newsletter_issues(xml)
        self.assertEqual(issue["url"], "https://example.org/notes")
        self.assertEqual(issue["paragraphs"], ["Full issue."])

    def test_one_dead_feed_preserves_previous_issues_and_isolates_other_publishers(self):
        dead = newsletters.PUBLICATIONS[0][2]

        def partial(url):
            if url == dead:
                raise OSError("offline")
            return RSS

        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "cache.json"
            def gather(fetch):
                return newsletters.gather(cache, fetch, lambda msg: None)
            first = gather(partial)
            self.assertEqual(first[0]["status"], "archive")
            self.assertTrue(first[0]["issues"][0]["url"].startswith("https://"))
            self.assertTrue(all(p["status"] == "feed" for p in first[1:]))
            live = gather(lambda url: RSS)
            failed = gather(partial)
            self.assertEqual(failed[0]["status"], "cached")
            self.assertEqual(live[0]["issues"], failed[0]["issues"])
