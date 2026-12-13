"""Attach published article text once per URL, before serializing an edition."""
from collections import Counter, defaultdict
from itertools import chain
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "reader/data/cache/article-text-v1.json"


def fetch_batch(targets):
    result = subprocess.run(
        ["deno", "run", "--frozen", "--allow-net", "reader/index_text.ts"],
        cwd=ROOT, input=json.dumps(targets), stdout=subprocess.PIPE,
        text=True, check=True, timeout=360,
    )
    return json.loads(result.stdout)


def enrich(stories, reads, log=print, fetch=fetch_batch, cache_path=CACHE):
    # Try the front-page leads and dedicated reads before alternate coverage.
    leads = [article for story in stories for article in story["articles"]
             if article["title"] == story["title"] and article["source"] == story["title_source"]]
    members = (article for story in stories for article in story["articles"])
    groups = defaultdict(list)
    for article in chain(leads, reads, members):
        url = article.get("url")
        if url and all(copy is not article for copy in groups[url]):
            groups[url].append(article)

    try:
        cache = json.loads(cache_path.read_text())
    except (OSError, ValueError):
        cache = {}
    if not isinstance(cache, dict):
        cache = {}
    now = time.time()
    targets = []
    for url, copies in groups.items():
        item = copies[0]
        feed_length = max(sum(map(len, a.get("paragraphs", []))) for a in copies)
        entry = cache.get(url)
        if entry and entry["title"] == item["title"]:
            ttl = 24 * 3600 if entry["body"] else 1800
            if now - entry["checked"] < ttl:
                continue
        targets.append({"url": url, "title": item["title"],
                        "excerpt": item.get("excerpt") or item.get("summary") or "",
                        "feedLength": feed_length})

    log(f"Indexing text for {len(targets)} of {len(groups)} article URLs…")
    # Network misses are normal batch results. A broken worker should fail the
    # build and leave the last published edition in place.
    results = fetch(targets) if targets else {}
    counts = Counter()
    target_urls = {item["url"] for item in targets}
    outcomes = dict(cached=0, refreshed=0, no_new_body=0, deferred=0)
    retained = 0
    next_cache = {}
    for url, copies in groups.items():
        title = copies[0]["title"]
        entry = cache.get(url)
        if entry and entry["title"] != title:
            entry = None
        body = entry and entry["body"]
        if url not in target_urls:
            outcomes["cached"] += 1
        elif url not in results:
            outcomes["deferred"] += 1
        else:
            fresh = results[url]
            outcomes["refreshed" if fresh else "no_new_body"] += 1
            # Keep retry timing separate from the last known successful fetch.
            last_success = now if fresh else (entry or {}).get("last_success")
            if not fresh and body:
                retained += 1
            body = fresh or body
            entry = {"checked": now, "last_success": last_success, "title": title, "body": body}
        if entry:
            next_cache[url] = entry
        source = "unavailable"
        body_length = sum(map(len, body["paragraphs"])) if body else 0
        for article in copies:
            existing = article.get("paragraphs", [])
            if body and body_length >= sum(map(len, existing)):
                article.update(body)
                source = body["text_source"]
            elif existing:
                article["text_source"] = "feed"
                if source == "unavailable" and any(line.strip() for line in existing):
                    source = "feed_fallback"
        counts[source] += 1

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=cache_path.parent, delete=False) as file:
        json.dump(next_cache, file, separators=(",", ":"))
    os.replace(file.name, cache_path)
    # Each worker outcome counts one URL. Coverage counts the actual displayed
    # copies, so a lead that is also a deep read contributes to both roles.
    def coverage(rows):
        with_text = sum(any(p.strip() for p in row.get("paragraphs", [])) for row in rows)
        return {"total": len(rows), "with_text": with_text}

    stats = {**counts, "urls": len(groups), "deferred": outcomes["deferred"],
             "outcomes": outcomes, "retained_after_miss": retained,
             "leads": coverage(leads), "reads": coverage(reads)}
    log(f"Article text: {stats}")
    return stats
