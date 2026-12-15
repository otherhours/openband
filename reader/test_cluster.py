import unittest
from unittest.mock import patch

from cluster import build_vectors, cluster, state_court_jurisdiction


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

    def test_state_court_stories_stay_separate(self):
        headlines = [
            "Florida court blocks abortion law",
            "Florida court blocks abortion law in ruling",
            "Florida court blocks abortion law after challenge",
            "Texas court blocks abortion law",
            "Texas court blocks abortion law in ruling",
        ] + [f"Unrelated background headline {i}" for i in range(100)]
        groups = cluster([{"title": title} for title in headlines])
        self.assertIn([0, 1, 2], groups)
        self.assertIn([3, 4], groups)

    def test_unknown_jurisdiction_cannot_bridge_conflicting_courts(self):
        articles = [{"title": title} for title in (
            "Florida court blocks abortion law",
            "Court blocks abortion law",
            "Texas court blocks abortion law",
        )]
        # Force the unknown article to merge first; the second edge must not
        # carry a different state into the resulting cluster.
        with patch("cluster.candidate_pairs", return_value=[(1, 0, 1), (1, 1, 2)]):
            groups = cluster(articles, threshold=0)
        self.assertIn([0, 1], groups)
        self.assertIn([2], groups)

    def test_state_court_detection_is_conservative(self):
        self.assertEqual(state_court_jurisdiction("New York Supreme Court rules"), "new york")
        self.assertEqual(state_court_jurisdiction("Florida's court rules"), "florida")
        self.assertIsNone(state_court_jurisdiction("Florida federal court rules"))
        self.assertIsNone(state_court_jurisdiction("Florida court and Texas court rule"))
        self.assertIsNone(state_court_jurisdiction("Court rules on Florida law"))

    def test_excerpt_terms_add_positive_evidence(self):
        title = "Harbor bridge reopens after repairs"
        articles = [{"title": title}, {"title": "Traffic resumes", "summary": title}]
        vectors, _ = build_vectors(articles)
        self.assertGreater(vectors[1]["bridge"], 0)
        self.assertEqual(cluster(articles), [[0, 1]])

    def test_common_identical_titles_still_respect_dates(self):
        articles = [{"title": "Harbor bridge reopens after repairs", "published_ts": day * 86400}
                    for day in (2, 1, 3, 1, 20)]
        self.assertEqual(cluster(articles), [[0, 1, 2, 3], [4]])

    def test_recurring_headlines_do_not_chain_across_weeks(self):
        articles = [{"title": "Regional rail strike disrupts travel", "published_ts": day * 86400}
                    for day in (1, 6, 11, 16)]
        self.assertEqual(cluster(articles), [[0, 1], [2, 3]])

    def test_unicode_headlines_match_without_splitting_names_at_accents(self):
        for title, other in [
            ("Montréal inaugure une bibliothèque", "Une bibliothèque inaugurée à Montréal"),
            ("Επαναλειτουργεί η γέφυρα στον Πειραιά", "Πειραιάς σήμερα επαναλειτουργεί η γέφυρα"),
            ("Музей открыл выставку в Казани", "В Казани открыли выставку в музее"),
            ("Місто відкриває новий міст", "Новий міст відкриває місто"),
            ("London’s new river station reopens", "London river station reopens"),
        ]:
            with self.subTest(title=title):
                # Compute document frequencies in a mixed edition.
                articles = [{"title": headline} for headline in (title, other)]
                articles += [{"title": f"Background bulletin {i}"} for i in range(40)]
                self.assertIn([0, 1], cluster(articles))

    def test_distinct_place_names_remain_distinct(self):
        vectors, _ = build_vectors([{"title": "Gävle’s park"}, {"title": "Gavle park"}])
        self.assertIn("gävle", vectors[0])
        self.assertNotIn("gävle", vectors[1])
