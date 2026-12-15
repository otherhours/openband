"""Offline evaluation on the UCI News Aggregator archive. See docs/discovery.md.

Use publisher and story labels only for scoring. Recreate UTC-day editions
from dated titles, with no summaries, link following or publisher requests.
"""
import argparse
import json
from collections import Counter
from datetime import date
from itertools import groupby
from zipfile import ZipFile

from cluster import cluster


def rows(handle):
    for line in handle:
        _, title, _, publisher, _, story, _, stamp = line.rstrip(b"\r\n").split(b"\t")
        yield {
            "title": title.decode("utf-8"),
            "published_ts": int(stamp) / 1000,
            "publisher": publisher,
            "reference": story,
        }


def pairs(labels):
    return sum(n * (n - 1) // 2 for n in Counter(labels).values())


def score(articles, groups):
    """Count pairs from distinct publishers without enumerating all pairs."""
    def cross_publisher(indices, by_story=False):
        def label(i):
            return articles[i]["reference"] if by_story else None
        return (pairs(label(i) for i in indices)
                - pairs((label(i), articles[i]["publisher"]) for i in indices))

    return Counter(
        days=1,
        articles=len(articles),
        reference_pairs=cross_publisher(range(len(articles)), True),
        grouped_pairs=sum(cross_publisher(group) for group in groups),
        agreed_pairs=sum(cross_publisher(group, True) for group in groups),
    )


def evaluate(handle, split):
    counts = Counter()
    # The archive is chronological. Reserve June onward for final comparisons.
    cutoff = (date(2014, 6, 1) - date(1970, 1, 1)).days
    for day, records in groupby(rows(handle), lambda row: int(row["published_ts"] // 86400)):
        if split != "all" and (day < cutoff) != (split == "development"):
            continue
        articles = list(records)
        counts.update(score(articles, cluster(articles)))
    if not counts["reference_pairs"]:
        raise ValueError("No reference pairs for this split")
    true = counts["agreed_pairs"]
    predicted, reference = counts["grouped_pairs"], counts["reference_pairs"]
    return dict(counts, precision=true / predicted if predicted else 0,
                recall=true / reference, f1=2 * true / (predicted + reference))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", help="Local news+aggregator.zip from UCI")
    parser.add_argument("--split", choices=["development", "held-out", "all"], default="all")
    options = parser.parse_args()
    with ZipFile(options.archive) as archive, archive.open("newsCorpora.csv") as stream:
        print(json.dumps(evaluate(stream, options.split), indent=2))
