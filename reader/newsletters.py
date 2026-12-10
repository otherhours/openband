"""Pull public newsletter issues when building the edition, once per publication."""
import concurrent.futures
import http.client
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen
from xml.etree.ElementTree import ParseError

import feeds

CACHE = Path(feeds.CACHE_DIR) / "newsletters.json"
MAX_BYTES = 8 * 1024 * 1024
# Each archive pick is a real issue to show on a first build if the feed is offline.
PUBLICATIONS = [
    ("Tedium", "Internet history", "https://feed.tedium.co/",
     "Seeing Red", "https://tedium.co/2026/12/06/tedium-red-custom-cms-astro-platform/", "2026-12-06"),
    ("GameDiscoverCo", "How games find players", "https://newsletter.gamediscover.co/feed",
     "How Horses Of Hoofprint Bay rode a niche to 50k sales, quick...",
     "https://newsletter.gamediscover.co/p/how-horses-of-hoofprint-bay-rode", "2026-12-01"),
    ("Web Curios", "Unusual finds from around the web", "https://webcurios.co.uk/feed/",
     "Webcurios 04/12/26", "https://webcurios.co.uk/webcurios-04-12-26/", "2026-12-04"),
    ("Construction Physics", "Engineering and infrastructure", "https://www.construction-physics.com/feed",
     "The Invention Algorithm", "https://www.construction-physics.com/p/the-invention-algorithm", "2026-11-27"),
]


def download(url):
    request = Request(url, headers={"User-Agent": feeds.UA, "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml"})
    with urlopen(request, timeout=15) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("feed exceeds the size limit")
    return data


def gather(cache=CACHE, fetch=download, log=print):
    try:
        cached = json.loads(cache.read_text())
    except (OSError, ValueError):
        cached = {}

    def pull(publication):
        name, topic, feed, title, url, published = publication
        try:
            issues = feeds.newsletter_issues(fetch(feed))
            if not issues:
                raise ValueError("no readable issue links")
            status = "feed"
        except (OSError, http.client.HTTPException, ValueError, ParseError) as error:
            log(f"Newsletter {name}: {type(error).__name__}: {error}")
            issues = cached.get(feed) if isinstance(cached, dict) else None
            status = "cached" if issues else "archive"
            issues = issues or [dict(title=title, url=url, published=published, paragraphs=[], links=[])]
        with_text = sum(bool(issue["paragraphs"]) for issue in issues)
        log(f"Newsletter {name}: {len(issues)} {status} issue(s), {with_text} with text")
        return dict(name=name, topic=topic, status=status, issues=issues)

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(PUBLICATIONS)) as pool:
        publications = list(pool.map(pull, PUBLICATIONS))
    good = {pub[2]: result["issues"] for pub, result in zip(PUBLICATIONS, publications)
            if result["status"] != "archive"}
    if good:
        cache.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile("w", dir=cache.parent, delete=False) as tmp:
            json.dump(good, tmp, separators=(",", ":"))
        Path(tmp.name).replace(cache)
    return publications
