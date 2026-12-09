import unittest

from cluster import cluster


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
