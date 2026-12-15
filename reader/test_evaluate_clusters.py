import unittest

from evaluate_clusters import score


class EvaluationTests(unittest.TestCase):
    def test_pairs_exclude_same_publisher_and_distinguish_merges_from_splits(self):
        articles = [{"publisher": source, "reference": story}
                    for source, story in [("a", 1), ("a", 1), ("b", 1), ("c", 2), ("d", 2)]]
        result = score(articles, [[0, 1, 2, 3], [4]])
        self.assertEqual(result["agreed_pairs"], 2)
        self.assertEqual(result["reference_pairs"], 3)
        self.assertEqual(result["grouped_pairs"], 5)
