"""Self-hosted RSS core HTTP server. Stdlib only -- no install step.

    python3 rss-core/server.py            # serve on 127.0.0.1:8000
    python3 rss-core/server.py 9000       # pick a port

Environment variables:
    RSS_CORE_HOST       bind address (default: 127.0.0.1)
    RSS_CORE_PORT       listen port (default: 8000)
    RSS_CORE_DATA_DIR   cache & edition.json directory (default: rss-core/data)
"""
import json
import mimetypes
import os
import posixpath
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import edition  # noqa: E402
import sources  # noqa: E402

WEB = os.path.realpath(os.path.join(ROOT, "..", "web"))
STALE_AFTER = 15 * 60

_state = {"data": None, "refreshing": False, "error": None, "last_run": 0.0}
_lock = threading.Lock()


def _log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def refresh(max_age=0):
    with _lock:
        if _state["refreshing"]:
            return False
        _state["refreshing"] = True
    try:
        _state["data"] = edition.build(max_age=max_age, log=_log)
        _state["error"] = None
        _state["last_run"] = time.time()
        return True
    except Exception as exc:  # noqa: BLE001
        _state["error"] = f"{type(exc).__name__}: {exc}"
        _log(f"refresh failed: {_state['error']}")
        return False
    finally:
        _state["refreshing"] = False


def ensure_data():
    if _state["data"] is None:
        cached = edition.load()
        if cached:
            _state["data"] = cached
            _state["last_run"] = os.path.getmtime(edition.OUT)
    stale = time.time() - _state["last_run"] > STALE_AFTER
    if (_state["data"] is None or stale) and not _state["refreshing"]:
        threading.Thread(target=refresh, kwargs={"max_age": 600}, daemon=True).start()
    return _state["data"]


def _slim(story):
    out = {k: v for k, v in story.items() if k not in ("articles", "framing")}
    out["framing"] = [
        {
            "lean_slug": f["lean_slug"],
            "lean_label": f["lean_label"],
            "count": f["count"],
            "id": f["article"]["id"],
            "title": f["article"]["title"],
            "source": f["article"]["source"],
            "url": f["article"]["url"],
        }
        for f in story["framing"]
    ]
    return out


def _int_param(query, key, default, lo, hi):
    try:
        value = int(query.get(key, [str(default)])[0])
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, value))


def filter_stories(stories, query):
    text = (query.get("q", [""])[0] or "").strip().lower()
    blindspot = query.get("blindspot", [""])[0]
    min_outlets = _int_param(query, "min_outlets", 2, 1, 500)
    owner = query.get("owner", [""])[0]
    country = query.get("country", [""])[0]
    sort = query.get("sort", ["rank"])[0]

    out = []
    for story in stories:
        if story["outlet_count"] < min_outlets:
            continue
        if blindspot in ("left", "right") and story["blindspot"] != blindspot:
            continue
        if blindspot == "any" and not story["blindspot"]:
            continue
        if owner and not any(owner == name for name, _ in story["owners"]):
            continue
        if country and country not in story["countries"]:
            continue
        if text:
            hay = (
                story["title"].lower()
                + " "
                + (story.get("summary") or "").lower()
                + " "
                + " ".join(a["source"].lower() for a in story["articles"])
            )
            if text not in hay:
                continue
        out.append(story)

    if sort == "newest":
        out.sort(key=lambda s: s["last_published"] or "", reverse=True)
    else:
        keys = {
            "rank": lambda s: -s["rank"],
            "outlets": lambda s: -s["outlet_count"],
            "left": lambda s: s["skew"],
            "right": lambda s: -s["skew"],
        }
        out.sort(key=keys.get(sort, keys["rank"]))
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "rss-core"

    def log_message(self, fmt, *args):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8", cache="no-store"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/refresh":
            threading.Thread(target=refresh, daemon=True).start()
            return self._send(202, {"status": "refreshing"})
        return self._send(404, {"error": "not found"})

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self.api(parsed.path, urllib.parse.parse_qs(parsed.query))
        return self.static(parsed.path)

    def api(self, path, query):
        if path == "/api/status":
            data = _state["data"]
            return self._send(200, {
                "refreshing": _state["refreshing"],
                "error": _state["error"],
                "has_data": bool(data),
                "meta": data["meta"] if data else None,
            })

        data = ensure_data()
        if data is None:
            return self._send(503, {
                "error": "still fetching initial feeds — retry shortly",
                "refreshing": _state["refreshing"],
            })

        if path == "/api/stories":
            matched = filter_stories(data["stories"], query)
            limit = _int_param(query, "limit", 60, 1, 200)
            offset = _int_param(query, "offset", 0, 0, len(matched))
            return self._send(200, {
                "meta": data["meta"],
                "total": len(matched),
                "stories": [_slim(s) for s in matched[offset:offset + limit]],
            })

        if path.startswith("/api/story/"):
            wanted = path.rsplit("/", 1)[-1]
            for story in data["stories"]:
                if story["id"] == wanted:
                    return self._send(200, {**story, "camp_pools": data["meta"].get("pools")})
            return self._send(404, {"error": "no such story"})

        if path == "/api/coverage":
            return self._send(200, {
                "meta": data["meta"],
                "buckets": [{"lean": l, "slug": s, "label": n} for l, s, n in sources.BUCKETS],
                "blindspots": {
                    "left": [_slim(s) for s in data["stories"] if s["blindspot"] == "left"],
                    "right": [_slim(s) for s in data["stories"] if s["blindspot"] == "right"],
                },
            })

        if path == "/api/matrix":
            col_count = _int_param(query, "cols", 8, 4, 12)
            source_map = {s["id"]: s for s in data["sources"]}
            counts = {}
            for story in data["stories"]:
                for art in story["articles"]:
                    sid = art["source_id"]
                    counts[sid] = counts.get(sid, 0) + 1
            top_ids = sorted(counts, key=lambda sid: (-counts[sid], source_map.get(sid, {}).get("name", sid)))[:col_count]
            columns = [
                {
                    "id": sid,
                    "name": source_map.get(sid, {}).get("name", sid),
                    "lean_slug": source_map.get(sid, {}).get("lean_slug", "unrated"),
                    "lean_label": source_map.get(sid, {}).get("lean_label", "Unrated"),
                    "cluster_count": counts[sid],
                }
                for sid in top_ids
            ]
            # Order columns across the spectrum (left -> center -> right) for visual scanning.
            lean_order = {"left": -2, "lean_left": -1, "center": 0, "lean_right": 1, "right": 2, "unrated": 9}
            columns.sort(key=lambda c: (lean_order.get(c["lean_slug"], 9), -c["cluster_count"], c["name"]))
            rows = [
                {
                    "id": s["id"],
                    "title": s["title"],
                    "title_source": s["title_source"],
                    "outlet_count": s["outlet_count"],
                    "blindspot": s["blindspot"],
                    "camp_counts": s["camp_counts"],
                    "bar": s["bar"],
                    "last_published": s["last_published"],
                    "rank": s["rank"],
                    "articles": [
                        {
                            "id": a["id"],
                            "source_id": a["source_id"],
                            "source": a["source"],
                            "title": a["title"],
                            "url": a["url"],
                            "published": a.get("published"),
                            "lean_slug": a.get("lean_slug", "unrated"),
                            "lean_label": a.get("lean_label", "Unrated"),
                        }
                        for a in s["articles"]
                    ],
                }
                for s in data["stories"]
            ]
            return self._send(200, {
                "meta": data["meta"],
                "columns": columns,
                "stories": rows,
            })

        if path == "/api/sources":
            counts = {r["source_id"]: r for r in data["report"]}
            return self._send(200, {
                "sources": [
                    dict(s, **{
                        "article_count": counts.get(s["id"], {}).get("count", 0),
                        "feeds_ok": counts.get(s["id"], {}).get("feeds_ok", 0),
                        "feeds": counts.get(s["id"], {}).get("feeds", len(s["urls"])),
                        "error": counts.get(s["id"], {}).get("error"),
                    })
                    for s in data["sources"]
                ],
                "buckets": [{"lean": l, "slug": s, "label": n} for l, s, n in sources.BUCKETS],
                "meta": data["meta"],
            })

        return self._send(404, {"error": "not found"})

    def static(self, path):
        if path == "/":
            path = "/index.html"
        clean = posixpath.normpath(urllib.parse.unquote(path)).lstrip("/")
        if clean.startswith("..") or "\x00" in clean:
            return self._send(404, "not found", "text/plain; charset=utf-8")
        target = os.path.realpath(os.path.join(WEB, clean))
        if os.path.commonpath([WEB, target]) != WEB or not os.path.isfile(target):
            return self._send(404, "not found", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        with open(target, "rb") as fh:
            body = fh.read()
        if ctype.startswith("text/") or ctype.endswith(("javascript", "json", "svg+xml")):
            ctype += "; charset=utf-8"
        cache = "public, max-age=86400" if clean.startswith("fonts/") else "no-cache"
        return self._send(200, body, ctype, cache=cache)


def main():
    host = os.environ.get("RSS_CORE_HOST", "127.0.0.1")
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("RSS_CORE_PORT", "8000"))
    cached = edition.load()
    if cached:
        _state["data"] = cached
        _state["last_run"] = os.path.getmtime(edition.OUT)
        age = int((time.time() - _state["last_run"]) / 60)
        _log(f"loaded {len(cached['stories'])} clusters from cache ({age} min old)")
    else:
        _log("no cached edition yet — first request will trigger a fetch")

    httpd = ThreadingHTTPServer((host, port), Handler)
    _log(f"rss-core serving at http://{host}:{port}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        _log("stopped")


if __name__ == "__main__":
    main()
