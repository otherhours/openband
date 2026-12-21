"""Feed fetching and parsing. Stdlib only -- no third-party dependencies.

Handles RSS 2.0, Atom, and RDF/RSS 1.0, normalizes entries into flat article
dicts, and caches raw bytes on disk.
"""
import concurrent.futures as futures
import email.utils
import gzip
import hashlib
import html
import io
import json
import os
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zlib
from datetime import datetime, timezone

import sources

DATA_DIR = os.environ.get("RSS_CORE_DATA_DIR") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "data"
)
CACHE_DIR = os.path.join(DATA_DIR, "cache")
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")
TIMEOUT = 20
TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
# Google News wraps titles as "Real headline - Outlet Name"
GNEWS_SUFFIX_RE = re.compile(r"\s+-\s+[A-Z][\w.&' ]{2,30}$")


def _strip_ns(tag):
    return tag.split("}", 1)[1] if "}" in tag else tag


def _text(el):
    if el is None:
        return ""
    raw = "".join(el.itertext())
    raw = html.unescape(raw)
    raw = TAG_RE.sub(" ", raw)
    raw = html.unescape(raw)
    return WS_RE.sub(" ", raw).strip()


def _find(node, *names):
    for child in node:
        if _strip_ns(child.tag) in names:
            return child
    return None


def safe_url(address):
    """Allow only credential-free http(s) URLs."""
    try:
        parsed = urllib.parse.urlsplit(address or "")
        return bool(
            parsed.scheme in ("http", "https")
            and parsed.hostname
            and not parsed.username
            and not parsed.password
            and "\\" not in address
        )
    except ValueError:
        return False


def _link(node):
    best = ""
    for child in node:
        if _strip_ns(child.tag) != "link":
            continue
        href = (child.get("href") or "").strip()
        if href:
            rel = child.get("rel", "alternate")
            if rel == "alternate":
                return href if safe_url(href) else ""
            best = best or href
        elif (child.text or "").strip():
            candidate = child.text.strip()
            return candidate if safe_url(candidate) else ""
    if not best:
        guid = _find(node, "guid", "id")
        if guid is not None and (guid.text or "").strip().startswith("http"):
            candidate = guid.text.strip()
            return candidate if safe_url(candidate) else ""
    return best if safe_url(best) else ""


def _published(node):
    for name in ("pubDate", "published", "updated", "date", "dc:date"):
        el = _find(node, name.split(":")[-1])
        if el is None or not (el.text or "").strip():
            continue
        raw = el.text.strip()
        try:
            dt = email.utils.parsedate_to_datetime(raw)
            if dt:
                return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            pass
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def _cache_path(url):
    return os.path.join(CACHE_DIR, hashlib.sha256(url.encode()).hexdigest() + ".xml")


def read_feed(stream, limit=16 * 1024 * 1024):
    """Read bounded feed bytes, including gzip served to identity requests."""
    data = stream.read(limit + 1)
    if len(data) <= limit and data.startswith(b"\x1f\x8b"):
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(data), mode="rb") as decoded:
                data = decoded.read(limit + 1)
        except (OSError, EOFError, zlib.error) as error:
            raise ValueError("invalid gzip feed") from error
    if len(data) > limit:
        raise ValueError("feed exceeds the size limit")
    return data


def fetch_raw(url, max_age=0):
    """Return feed bytes, reusing a cached copy younger than `max_age` seconds."""
    path = _cache_path(url)
    if max_age and os.path.exists(path) and time.time() - os.path.getmtime(path) < max_age:
        with open(path, "rb") as fh:
            return read_feed(fh)
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
        "Accept-Language": "en-US,en;q=0.9",
    })
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        data = read_feed(resp)
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(data)
    return data


def _entries(data):
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        cleaned = re.sub(rb"[\x00-\x08\x0b\x0c\x0e-\x1f]", b"", data)
        root = ET.fromstring(cleaned)
    return (el for el in root.iter() if _strip_ns(el.tag) in ("item", "entry"))


def parse(data, source):
    """Feed bytes -> list of article dicts stamped with their source metadata."""
    nodes = _entries(data)
    is_gnews = "news.google.com" in source["url"]
    out, seen = [], set()

    for node in nodes:
        title = _text(_find(node, "title"))
        if not title:
            continue
        if is_gnews:
            title = GNEWS_SUFFIX_RE.sub("", title).strip()

        link = _link(node)
        key = link or title.lower()
        if key in seen:
            continue
        seen.add(key)

        summary = _text(_find(node, "description", "summary", "content", "encoded"))
        if is_gnews:
            summary = ""
        if len(summary) > 400:
            summary = summary[:400].rsplit(" ", 1)[0] + "…"

        published = _published(node)
        out.append({
            "id": hashlib.sha256((source["id"] + "|" + key).encode()).hexdigest()[:16],
            "title": title,
            "summary": summary,
            "url": link,
            "published": published.astimezone(timezone.utc).isoformat() if published else None,
            "published_ts": published.timestamp() if published else None,
            "source_id": source["id"],
            "source": source["name"],
            "lean": source["lean"],
            "lean_slug": source["lean_slug"],
            "lean_label": source["lean_label"],
            "factuality": source["factuality"],
            "owner": source["owner"],
            "country": source["country"],
        })
    return out


def syndicated_post(max_age):
    """Adapt Feedly's copy of the Post's world RSS metadata to the normal parser."""
    stream_id = "feed/" + sources.POST_WORLD
    query = urllib.parse.urlencode({"streamId": stream_id, "count": 70})
    stream = json.loads(fetch_raw("https://cloud.feedly.com/v3/streams/contents?" + query, max_age))
    if stream.get("id") != stream_id or not isinstance(stream.get("items"), list):
        raise ValueError("unexpected syndicated Post feed")
    channel = ET.Element("channel")
    for record in stream["items"]:
        url = record.get("canonicalUrl") or ""
        stamp = record.get("published")
        title = record.get("title")
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme != "https" or parsed.hostname not in {"www.washingtonpost.com", "washingtonpost.com"}:
            continue
        if not isinstance(title, str) or not title or not isinstance(stamp, (int, float)):
            continue
        try:
            date = datetime.fromtimestamp(stamp / 1000, timezone.utc)
        except (OverflowError, OSError, ValueError):
            continue
        entry = ET.SubElement(channel, "item")
        ET.SubElement(entry, "title").text = title
        ET.SubElement(entry, "link").text = url
        ET.SubElement(entry, "pubDate").text = email.utils.format_datetime(date)
        summary = record.get("summary")
        if isinstance(summary, dict) and isinstance(summary.get("content"), str):
            ET.SubElement(entry, "description").text = summary["content"]
    if not len(channel):
        raise ValueError("syndicated Post feed has no publisher links")
    return ET.tostring(channel, encoding="utf-8")


def fetch_all(source_list=None, max_age=0, workers=20, per_source_limit=70, log=print):
    """Fetch every feed of every source in parallel and de-duplicate per outlet."""
    source_list = source_list or sources.SOURCES
    tasks = [(src, url) for src in source_list for url in src.get("urls", [src["url"]])]

    def one(task):
        src, url = task
        started = time.time()
        try:
            try:
                items = parse(fetch_raw(url, max_age=max_age), src)
                if not items:
                    raise ValueError("feed contains no articles")
            except Exception:
                if url != sources.POST_WORLD:
                    raise
                items = parse(syndicated_post(max_age), src)
            return src, url, items, None, time.time() - started
        except Exception as exc:  # noqa: BLE001 - report dead feeds instead of crashing
            return src, url, [], f"{type(exc).__name__}: {exc}", time.time() - started

    per_source = {
        src["id"]: {
            "articles": [], "seen": set(), "errors": [], "feeds": 0,
            "ok": 0, "seconds": 0.0,
        }
        for src in source_list
    }

    with futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for src, url, items, err, secs in pool.map(one, tasks):
            slot = per_source[src["id"]]
            slot["feeds"] += 1
            slot["seconds"] += secs
            if err:
                slot["errors"].append(f"{url.rsplit('/', 1)[-1] or url}: {err}")
                if log:
                    log(f"  ! {src['name']} <{url}>: {err}")
                continue
            slot["ok"] += 1
            for art in items:
                key = (art["url"] or art["title"]).lower()
                if key in slot["seen"]:
                    continue
                slot["seen"].add(key)
                slot["articles"].append(art)

    articles, report = [], []
    for src in source_list:
        slot = per_source[src["id"]]
        kept = sorted(slot["articles"], key=lambda a: -(a["published_ts"] or 0))[:per_source_limit]
        articles.extend(kept)
        report.append({
            "source_id": src["id"],
            "source": src["name"],
            "count": len(kept),
            "feeds": slot["feeds"],
            "feeds_ok": slot["ok"],
            "error": "; ".join(slot["errors"]) or None,
            "seconds": round(slot["seconds"], 2),
        })

    ok = sum(1 for r in report if r["count"])
    if log:
        log(f"  fetched {len(articles)} articles from {ok}/{len(report)} sources ({len(tasks)} feeds)")
    return articles, report


if __name__ == "__main__":
    arts, rep = fetch_all(max_age=600)
    for r in sorted(rep, key=lambda r: -r["count"]):
        print(f"{r['count']:4}  {r['source']:32} {r['error'] or ''}")
    if arts:
        print(json.dumps(arts[0], indent=2)[:600])
