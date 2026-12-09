"""Select individual publisher pieces from the same fetch used for coverage."""

from collections import Counter
from urllib.parse import urlsplit


PUBLISHERS = {"wapo", "wsj", "semafor"}


def select_reads(articles, per_publisher=10):
    """Keep the newest pieces from each desk, including single-source stories."""
    counts = Counter()
    seen = set()
    reads = []
    # feeds.parse emits UTC ISO timestamps. Undated items belong at the end.
    newest = sorted(articles, key=lambda item: item.get("published") or "", reverse=True)
    for article in newest:
        publisher = article["source_id"]
        if publisher not in PUBLISHERS or counts[publisher] >= per_publisher:
            continue
        title = article["title"].strip()
        url = article["url"].strip()
        try:
            link = urlsplit(url)
            valid_link = link.scheme in {"http", "https"} and bool(link.hostname)
        except ValueError:
            valid_link = False
        key = (publisher, title.casefold())
        if not title or not valid_link or key in seen:
            continue
        seen.add(key)
        counts[publisher] += 1
        excerpt = (article.get("summary") or "").strip()
        reads.append({
            "id": article["id"],
            "source_id": publisher,
            "source": article["source"],
            "title": title,
            "url": url,
            "excerpt": excerpt if excerpt.casefold() != title.casefold() else "",
            **({"paragraphs": article["paragraphs"]} if article.get("paragraphs") else {}),
            "published": article.get("published"),
        })
    return reads
