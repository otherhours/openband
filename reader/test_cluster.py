import itertools
import unittest

from cluster import build_vectors, cluster, cosine


class ClusterTests(unittest.TestCase):
    def test_tax_proposals_in_different_places_stay_separate(self):
        headlines = [
            "Brazil proposes tech tax",
            "NYC proposes millionaire tax",
            "NYC millionaire tax to fund free childcare",
            "Court hears NYC transit case",
            "Brazil elects federal judges",
        ]
        groups = cluster([{"title": title} for title in headlines])

        self.assertIn([0], groups)
        self.assertIn([1, 2], groups)

    def test_summary_is_weaker_positive_evidence(self):
        vectors, _ = build_vectors([
            {"title": "Township", "summary": "Reservoir"},
            {"title": "Reservoir"},
            {"title": "Township"},
        ])
        self.assertGreater(cosine(vectors[0], vectors[1]), 0)
        self.assertLess(cosine(vectors[0], vectors[1]), cosine(vectors[0], vectors[2]))

    def test_disabled_summary_adds_no_terms_to_the_index(self):
        vectors, df = build_vectors(
            [{"title": "Township", "summary": "Reservoir"}], summary_weight=0
        )
        self.assertNotIn("reservoir", vectors[0])
        self.assertNotIn("reservoir", df)

    def test_reworded_headlines_can_match_through_summaries(self):
        articles = [
            {"title": "Riverton reservoir spillway reopens",
             "summary": "Repairs conclude at Northlake Dam."},
            {"title": "Northlake Dam repairs conclude",
             "summary": "Riverton reservoir spillway reopens."},
        ]
        self.assertEqual(cluster(articles), [[0, 1]])

    def test_group_span_includes_exactly_six_days(self):
        first, last = 0, 6 * 86400
        title = "Hawthorn township reservoir restoration permit"
        for extra, count in [(0, 1), (1, 2)]:
            with self.subTest(extra_seconds=extra):
                articles = [{"title": title, "published_ts": t} for t in (first, last + extra)]
                self.assertEqual(len(cluster(articles)), count)

    def test_bridge_cannot_extend_the_group_span_in_any_input_order(self):
        day = 86400
        for middle in (5 * day, None):
            articles = [
                {"id": uid, "title": "Hawthorn township reservoir restoration permit",
                 "published_ts": stamp}
                for uid, stamp in [("a", day), ("b", middle), ("c", 11 * day)]
            ]
            partitions = set()
            for order in itertools.permutations(articles):
                with self.subTest(middle=middle, order=[a["id"] for a in order]):
                    groups = cluster(order)
                    self.assertEqual(sorted(map(len, groups)), [1, 2])
                    members = frozenset(frozenset(order[i]["id"] for i in g) for g in groups)
                    self.assertFalse(any({"a", "c"} <= group for group in members))
                    partitions.add(members)
            self.assertEqual(len(partitions), 1)

    def test_undated_articles_still_group(self):
        articles = [{"title": "Hawthorn township reservoir restoration permit"}] * 3
        self.assertEqual(cluster(articles), [[0, 1, 2]])
