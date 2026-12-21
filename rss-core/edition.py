"""Edition pipeline: feeds -> clusters -> coverage -> sources -> data/edition.json."""
import json
import os
import sys
import time

import analyze
import feeds
import sources

OUT = os.path.join(feeds.DATA_DIR, "edition.json")


def build(max_age=0, min_outlets=2, source_list=None, log=print):
    started = time.time()
    if log:
        log("fetching feeds…")
    articles, report = feeds.fetch_all(source_list=source_list, max_age=max_age, log=log)
    if not articles:
        raise RuntimeError("no articles fetched — check network connectivity")

    if log:
        log("clustering and analyzing coverage…")
    stories, pools = analyze.analyze(articles, min_outlets=min_outlets)
    meta = analyze.overview(articles, stories, pools, report)
    meta["seconds"] = round(time.time() - started, 1)

    payload = {
        "meta": meta,
        "stories": stories,
        "sources": source_list or sources.SOURCES,
        "report": report,
    }
    os.makedirs(feeds.DATA_DIR, exist_ok=True)
    tmp = OUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    os.replace(tmp, OUT)

    if log:
        log(
            f"{meta['article_count']} articles -> {meta['story_count']} clusters "
            f"({meta['sources_ok']}/{meta['source_count']} sources) in {meta['seconds']}s"
        )
    return payload


def load():
    if not os.path.exists(OUT):
        return None
    with open(OUT, encoding="utf-8") as fh:
        return json.load(fh)


if __name__ == "__main__":
    age = int(sys.argv[1]) if len(sys.argv) > 1 else 0
    build(max_age=age)
