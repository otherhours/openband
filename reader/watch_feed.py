"""Openband's YouTube uploads, read from the channels' public Atom feeds."""
import concurrent.futures
import datetime as dt
import functools
import html.parser
import http.client
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.parse import parse_qs, quote, unquote, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree

from subject_tags import tags

BASE = Path(__file__).resolve().parent
CACHE = BASE / "data" / "cache" / "watch"
SEED = BASE / "web" / "watch.json"
CHANNEL = re.compile(r"UC[\w-]{22}", re.ASCII)
VIDEO = re.compile(r"[\w-]{11}", re.ASCII)
HANDLE = re.compile(r"@[\w.·-]{1,40}", re.UNICODE)
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}
ORIGIN = "https://www.youtube.com"
TTL = 15 * 60
DEFAULTS = {
    "UC9h8BDcXwkhZtnqoQJ7PggA": ("WarFronts", "@warographics643"),
    "UC9PBzalIcEQCsiIkq36PyUA": ("Digital Foundry", "@DigitalFoundry"),
    "UC-uhvujip5deVcEtLxnW8qg": ("TLDR News Global", "@TLDRnewsGLOBAL"),
    "UC7_gcs09iThXybpVgjHZ_7g": ("PBS Space Time", "@pbsspacetime"),
}
# Concurrent visits to the same feed share a refresh; the cache directory is
# also read by the static builder, so each on-disk update is atomic.
_LOCKS = [threading.Lock() for _ in range(16)]


def _read_json(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


@functools.lru_cache(maxsize=1)
def _snapshot():
    data = _read_json(SEED)
    by_channel = {c["id"]: {"name": c["name"], "videos": []} for c in data.get("channels", [])}
    for video in data.get("videos", []):
        if video["channel_id"] in by_channel:
            by_channel[video["channel_id"]]["videos"].append(video)
    return by_channel


def _request(path, limit):
    request = Request(ORIGIN + path, headers={"User-Agent": "Mozilla/5.0 (compatible; Openband)"})
    with urlopen(request, timeout=6) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("YouTube returned an oversized response.")
    return raw


def parse_feed(raw, channel):
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I):
        raise ValueError("Invalid feed.")
    root = ElementTree.fromstring(raw)
    source = (root.findtext("yt:channelId", "", NS) or "").strip()
    name = (root.findtext("a:author/a:name", "", NS) or root.findtext("a:title", "", NS)).strip()
    if root.tag != "{%s}feed" % NS["a"] or source not in (channel, channel[2:]) or not name:
        raise ValueError("Unexpected channel feed.")
    videos = {}
    for entry in root.findall("a:entry", NS)[:50]:
        vid = entry.findtext("yt:videoId", "", NS)
        creator = entry.findtext("yt:channelId", "", NS)
        title = entry.findtext("a:title", "", NS).strip()
        if not VIDEO.fullmatch(vid) or creator not in ("", channel, channel[2:]) or not title:
            continue
        try:
            stamp = dt.datetime.fromisoformat(entry.findtext("a:published", "", NS).replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                continue
        except ValueError:
            continue
        videos[vid] = {"id": vid, "channel_id": channel, "title": title[:500],
                       "published": stamp.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                       "thumbnail": "https://i.ytimg.com/vi/%s/mqdefault.jpg" % vid}
        media = entry.find(".//{http://search.yahoo.com/mrss/}content")
        duration = media.get("duration", "") if media is not None else ""
        if re.fullmatch(r"[0-9]{1,7}", duration) and int(duration) > 0:
            videos[vid]["duration_seconds"] = int(duration)
        description = (entry.findtext(".//{http://search.yahoo.com/mrss/}description")
                       or entry.findtext("a:summary", "", NS))
        labels = tags(description)
        if labels:
            videos[vid]["tags"] = labels
    return {"name": name[:140], "videos": list(videos.values())}


def _write_cache(path, data):
    tmp_path = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as f:
            tmp_path = Path(f.name)
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp_path, path)
    except OSError:
        # Read-only deployments can still serve this response.
        pass
    finally:
        if tmp_path:
            tmp_path.unlink(missing_ok=True)


def _channel(channel):
    if not CHANNEL.fullmatch(channel):
        raise ValueError("Invalid YouTube channel ID.")
    snapshot = _snapshot().get(channel, {})
    path = CACHE / (channel + ".json")
    with _LOCKS[hash(channel) % len(_LOCKS)]:
        cached = _read_json(path)
        previous = cached.get("feed") or snapshot
        stale = bool(cached.get("stale"))
        now = time.time()
        if cached.get("checked", 0) > now - (120 if stale else TTL):
            return previous, stale
        try:
            feed = parse_feed(_request("/feeds/videos.xml?channel_id=" + channel, 1024 * 1024), channel)
            old_videos = {v["id"]: v for v in previous.get("videos", [])}
            for v in feed["videos"]:
                old = old_videos.get(v["id"], {})
                if "duration_seconds" not in v and old.get("duration_seconds"):
                    v["duration_seconds"] = old["duration_seconds"]
                if old.get("thumbnail", "").startswith("watch-art/"):
                    v["thumbnail"] = old["thumbnail"]
            stale = False
        except (OSError, ValueError, ElementTree.ParseError, http.client.HTTPException):
            feed, stale = previous, True
        _write_cache(path, {"checked": now, "stale": stale, "feed": feed})
        return feed, stale


def get_watch(ids=None):
    if ids is None:
        ids = list(DEFAULTS)
    ids = list(dict.fromkeys(ids))
    if len(ids) > 32 or any(not isinstance(i, str) or not CHANNEL.fullmatch(i) for i in ids):
        raise ValueError("Choose up to 32 valid YouTube channel IDs.")
    channels, videos, stale_channels = [], {}, []
    if ids:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(ids))) as pool:
            for channel, (feed, stale) in zip(ids, pool.map(_channel, ids)):
                if stale:
                    stale_channels.append(channel)
                default = DEFAULTS.get(channel)
                channels.append({"id": channel, "name": feed.get("name") or (default[0] if default else channel),
                                 **({"handle": default[1]} if default else {})})
                videos.update((v["id"], v) for v in feed.get("videos", []))
    ordered = sorted(videos.values(), key=lambda v: (v["published"], v["id"]), reverse=True)
    return {"channels": channels, "videos": ordered, "stale_channels": stale_channels}


class _ChannelPage(html.parser.HTMLParser):
    channel = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and attrs.get("itemprop") == "channelId":
            self.channel = attrs.get("content")
        elif tag == "link" and attrs.get("type") == "application/rss+xml":
            parts = urlsplit(attrs.get("href") or "")
            if parts.hostname in (None, "www.youtube.com", "youtube.com") and parts.path == "/feeds/videos.xml":
                self.channel = parse_qs(parts.query).get("channel_id", [None])[0]


def resolve_channel(ref):
    """Return the channel's verified ID and name for an ID, handle or profile URL."""
    ref = (ref or "").strip()
    if not ref or len(ref) > 512:
        raise ValueError("Enter a YouTube channel ID, @handle or profile URL.")
    if re.match(r"^(?:www\.|m\.)?youtube\.com/", ref, re.I):
        ref = "https://" + ref
    if "://" in ref:
        url = urlsplit(ref)
        if url.scheme != "https" or url.netloc.lower() not in {"youtube.com", "www.youtube.com", "m.youtube.com"}:
            raise ValueError("Enter a YouTube channel URL.")
        parts = unquote(url.path).strip("/").split("/")
        if parts[-1] in ("videos", "featured", "streams", "shorts"):
            parts.pop()
        if len(parts) == 2 and parts[0] == "channel":
            ref = parts[1]
        elif len(parts) == 1:
            ref = parts[0]
        else:
            raise ValueError("Enter a YouTube channel ID, @handle or profile URL.")
    for channel, (name, handle) in DEFAULTS.items():
        if ref.casefold() == handle.casefold() or ref == channel:
            return {"id": channel, "name": name, "handle": handle}
    if HANDLE.fullmatch(ref):
        page = _ChannelPage()
        try:
            page.feed(_request("/" + quote(ref, safe="@"), 3_500_000).decode("utf-8", "replace"))
            page.close()
        except (OSError, ValueError, http.client.HTTPException) as exc:
            raise RuntimeError("YouTube could not verify that handle. Try its channel ID.") from exc
        if not CHANNEL.fullmatch(page.channel or ""):
            raise ValueError("Could not find that channel. Try its channel ID.")
        ref = page.channel
    elif not CHANNEL.fullmatch(ref):
        raise ValueError("Enter a YouTube channel ID, @handle or profile URL.")
    feed, _ = _channel(ref)
    if not feed:
        raise RuntimeError("YouTube could not load that channel's uploads. Check the ID and try again.")
    return {"id": ref, "name": feed["name"]}
