"""Build the shared, link-only edition directly from feeds.

Do not load pipeline.OUT, the article text cache, personal searches, or LLM
results. Feed descriptions help with clustering but are excluded from the output.
"""
from urllib.parse import urlsplit

import analyze
import feeds
import newsletters
import sources
import watch_feed
from reading_desk import select_reads


def fields(record, names):
    return {name: record[name] for name in names.split() if name in record}


def publisher_url(address):
    try:
        link = urlsplit(address or "")
        host = (link.hostname or "").rstrip(".").lower()
        return (link.scheme in ("https", "http") and host and not link.username
                and not link.password and "\\" not in address
                and not any(host == domain or host.endswith("." + domain) for domain in (
                    "archive.org", "archive.is", "archive.today", "archive.ph", "archive.md",
                    "archive.vn", "archive.fo", "archive.li")))
    except ValueError:
        return False


def headline(item):
    return fields(item, "id title source source_id published url lean_slug lean_label")


def public_story(story):
    result = fields(story, "id title title_source first_published last_published rank "
                    "outlet_count article_count countries bar owners camp_counts blindspot skew")
    result["articles"] = [headline(article) for article in story["articles"]]
    return result


def gather(max_age=0, log=print):
    articles, report = feeds.fetch_all(max_age=max_age, log=log)
    articles = [item for item in articles if publisher_url(item.get("url"))]
    if not articles:
        raise RuntimeError("No usable publisher links")
    stories, pools = analyze.analyze(articles)
    if not stories:
        raise RuntimeError("No multi-source stories. Keep the last published edition.")
    meta = analyze.overview(articles, stories, pools, report)
    desk = []
    counts = {row["source_id"]: row for row in report}
    for source in sources.SOURCES:
        row = counts.get(source["id"], {})
        desk.append(dict(fields(source, "id name lean_slug owner country factuality"),
                         article_count=row.get("count", 0), feeds=row.get("feeds", 0),
                         feeds_ok=row.get("feeds_ok", 0)))
    letters = []
    for publication in newsletters.gather(log=log):
        issues = [dict(fields(item, "title url"), published=item.get("published") or None)
                  for item in publication["issues"]
                  if publisher_url(item.get("url"))]
        letters.append(dict(fields(publication, "name topic status"), issues=issues))
    return {
        "format": "openband-public-v1",
        "meta": fields(meta, "generated pools article_count story_count top_owners bar"),
        "stories": [public_story(story) for story in stories],
        "reads": [headline(item) for item in select_reads(articles)],
        "sources": desk,
        "newsletters": letters,
    }


def watch():
    feed = watch_feed.get_watch(None)
    videos = [fields(item, "id title channel_id published duration_seconds") for item in feed["videos"]]
    for video in videos:
        video["thumbnail"] = f"https://i.ytimg.com/vi/{video['id']}/mqdefault.jpg"
    return {
        "channels": [fields(item, "id name handle") for item in feed["channels"]],
        "videos": videos,
        "stale_channels": feed["stale_channels"],
    }
