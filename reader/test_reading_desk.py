import unittest

from reading_desk import select_reads


def article(publisher, day, title, **overrides):
    return {
        "id": f"{publisher}-{day}", "source_id": publisher, "source": publisher,
        "title": title, "summary": f"Excerpt for {title}",
        "url": f"https://example.org/{publisher}/{day}",
        "published": f"2026-12-{day:02d}T12:00:00+00:00", **overrides,
    }


class ReadingDeskTests(unittest.TestCase):
    def test_keeps_individual_pieces_in_date_order_with_space_for_each_publisher(self):
        result = select_reads([
            article("wsj", 1, "First WSJ story"), article("wsj", 3, "New WSJ story"),
            article("wapo", 2, "Post exclusive"), article("semafor", 2, "Semafor exclusive"),
            article("other", 4, "Another outlet"),
        ], per_publisher=1)
        self.assertEqual([row["id"] for row in result], ["wsj-3", "wapo-2", "semafor-2"])
        self.assertEqual(result[0]["excerpt"], "Excerpt for New WSJ story")

    def test_duplicate_and_unusable_entries_do_not_consume_the_publisher_limit(self):
        result = select_reads([
            article("wsj", 4, "Missing link", url=""),
            article("wsj", 3, "Headline", summary="Headline"),
            article("wsj", 2, "Headline"),
            article("wsj", 1, "Additional story"),
        ], per_publisher=2)
        self.assertEqual([row["id"] for row in result], ["wsj-3", "wsj-1"])
        self.assertEqual(result[0]["excerpt"], "")


if __name__ == "__main__":
    unittest.main()
