import unittest
import xml.etree.ElementTree as ET

import feeds
import sources
from feed_text import MAX_CHARACTERS, publisher_paragraphs
from reading_desk import select_reads


class FeedTextTests(unittest.TestCase):
    def test_rss_keeps_publisher_paragraphs_as_text_separate_from_the_excerpt(self):
        data = b'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
        <item><title>Harbor repair schedule</title><link>https://example.com/harbor</link>
        <description>Opening excerpt.</description><content:encoded><![CDATA[
        <figure><img src="https://example.com/tracker"/><figcaption>Photo credit</figcaption></figure>
        <p>Engineers inspected the <a href="/bridge">harbor bridge</a> on Monday morning.</p>
        <p>Workers reopened the eastern crossing at noon after completing the final inspections.</p>
        <p>Read more at the publisher.</p><script>hidden()</script>
        ]]></content:encoded></item></channel></rss>'''
        article, = feeds.parse(data, sources.BY_ID["semafor"])
        self.assertEqual(article["summary"], "Opening excerpt.")
        self.assertEqual(article["paragraphs"], [
            "Engineers inspected the harbor bridge on Monday morning.",
            "Workers reopened the eastern crossing at noon after completing the final inspections.",
        ])
        self.assertEqual(select_reads([article])[0]["paragraphs"], article["paragraphs"])

    def test_atom_xhtml_preserves_inline_spacing_and_multiple_paragraphs(self):
        entry = ET.fromstring('''<entry xmlns="http://www.w3.org/2005/Atom">
        <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">
        <p>Scientists <em>confirmed</em> the observation during the latest experiment.</p>
        <p>Their tests found repeatable results in the second independent experiment.</p>
        </div></content></entry>''')
        self.assertEqual(len(publisher_paragraphs(entry, "")), 2)
        self.assertIn("Scientists confirmed the observation", publisher_paragraphs(entry, "")[0])

    def test_only_inline_text_content_is_accepted(self):
        for xml in [
            '<content xmlns="http://search.yahoo.com/mrss/">media metadata</content>',
            '<content xmlns="http://www.w3.org/2005/Atom" src="https://example.com/a"/>',
            '<content xmlns="http://www.w3.org/2005/Atom" type="image/jpeg">binary</content>',
        ]:
            self.assertEqual(publisher_paragraphs(ET.fromstring("<item>" + xml + "</item>"), ""), [])

    def test_long_copy_has_a_bounded_size_and_newlines_survive_plain_text(self):
        text = "A complete paragraph opens the report.\n\n" + ("Reporting continues. " * (MAX_CHARACTERS // 15))
        entry = ET.fromstring('<entry><content xmlns="http://www.w3.org/2005/Atom"/></entry>')
        entry[0].text = text
        paragraphs = publisher_paragraphs(entry, "")
        self.assertEqual(paragraphs[0], "A complete paragraph opens the report.")
        self.assertTrue(paragraphs[1].endswith("…"))
        self.assertLessEqual(sum(map(len, paragraphs)), MAX_CHARACTERS)
        entry[0].text = "Reporting continues. " * (MAX_CHARACTERS // 15)
        self.assertTrue(publisher_paragraphs(entry, "")[0].endswith("…"))
