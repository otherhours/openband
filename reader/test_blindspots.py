import unittest

from analyze import build_story, pool_sizes


def outlet(index, lean):
    return {
        "id": f"{index:016x}", "source_id": f"outlet-{index}", "source": f"Outlet {index}",
        "title": "City museum reopens after extensive repairs", "summary": "", "published_ts": 60,
        "lean": lean, "lean_slug": {-1: "lean_left", 0: "center", 1: "lean_right"}[lean],
        "factuality": "high", "owner": f"Owner {index}", "country": "US",
    }


class BlindspotTests(unittest.TestCase):
    def test_a_side_without_respondents_does_not_qualify_as_silent(self):
        articles = [outlet(i, -1) for i in range(5)]
        pools = pool_sizes(articles + [articles[0]])
        self.assertEqual(pools, {"left": 5, "center": 0, "right": 0})
        story = build_story(articles, list(range(len(articles))), pools, 60)
        self.assertIsNone(story["blindspot"])
        self.assertIsNone(story["camp_rates"]["right"])

    def test_coverage_threshold_uses_the_responding_outlets_on_each_side(self):
        articles = [outlet(i, -1) for i in range(4)] + [outlet(4, 1)]
        story = build_story(articles, list(range(5)), {"left": 20, "center": 0, "right": 15}, 60)
        self.assertEqual(story["blindspot"], "right")
        self.assertEqual(story["camp_counts"], {"left": 4, "right": 1})
        # One of 14 is just above 7%, even though it rounds to 7% visually.
        story = build_story(articles, list(range(5)), {"left": 20, "center": 0, "right": 14}, 60)
        self.assertIsNone(story["blindspot"])
