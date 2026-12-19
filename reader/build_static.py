"""Build the static Openband site and its portable HTML edition in docs/.

    python3 build_static.py [max_age_seconds]
"""
import argparse
import concurrent.futures
import http.client
import json
import shutil
import time
from pathlib import Path
from urllib.request import urlopen

import export_standalone
import llm_summary
import pipeline
import watch_feed
import public_edition

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DOCS = ROOT / "docs"


def build(payload):
    """Trim the payload to what the front end actually reads."""
    stories = []
    for story in payload["stories"]:
        # all_articles duplicates `articles` and is only used to rank centrality
        # during analysis — dropping it removes a third of the bundle.
        stories.append({k: v for k, v in story.items() if k != "all_articles"})

    counts = {r["source_id"]: r for r in payload["report"]}
    sources = [dict(s, **{
        "article_count": counts.get(s["id"], {}).get("count", 0),
        "feeds_ok": counts.get(s["id"], {}).get("feeds_ok", 0),
        "feeds": counts.get(s["id"], {}).get("feeds", len(s["urls"])),
        "error": counts.get(s["id"], {}).get("error"),
    }) for s in payload["sources"]]

    return {
        "meta": payload["meta"], "stories": stories, "sources": sources,
        "reads": payload.get("reads", []), "newsletters": payload.get("newsletters", []),
        "static": True, "built": time.time(),
        # Shipped so on-demand summaries written in the browser use exactly the
        # same instructions and model order as the Python path — one source of
        # truth rather than a copy in app.js that drifts.
        "prompt": llm_summary.SYSTEM,
        "models": llm_summary.model_chain(llm_summary.DEFAULT_MODELS["gemini"])
                  or llm_summary.DEFAULT_MODELS["gemini"].split(","),
    }


def store_thumbnail(video):
    """Use a local image in the downloadable edition when YouTube provides it."""
    video_id = video["id"]
    canonical = f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg"
    if not watch_feed.VIDEO.fullmatch(video_id) or video.get("thumbnail") != canonical:
        return
    relative = f"watch-art/{video_id}.jpg"
    path = DOCS / relative
    if not path.exists():
        try:
            with urlopen(canonical, timeout=6) as response:
                image = response.read(256_001)
            if len(image) > 256_000 or not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
                return
            path.write_bytes(image)
        except (OSError, http.client.HTTPException):
            return
    video["thumbnail"] = relative


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("max_age", nargs="?", type=int, default=900)
    parser.add_argument("--public", action="store_true", help="build a link-only preview")
    parser.add_argument("--edition-data", type=Path, metavar="DIRECTORY",
                        help="write the two hosted edition JSON files")
    args = parser.parse_args()
    max_age = args.max_age
    following = None
    if args.edition_data or args.public:
        bundle, following = public_edition.gather_with_following()
        watch = public_edition.watch()
    else:
        payload = pipeline.load()
        if not payload or "newsletters" not in payload or "article_text" not in payload["meta"] or (time.time() - Path(pipeline.OUT).stat().st_mtime) > max_age:
            payload = pipeline.run(max_age=max_age)

        bundle = build(payload)
        watch = watch_feed.get_watch(None)
    if args.edition_data:
        directory = args.edition_data
        directory.mkdir(parents=True, exist_ok=True)
        for name, value in (("edition.json", bundle), ("watch.json", watch), ("following.json", following)):
            (directory / name).write_text(json.dumps(value, separators=(",", ":")), encoding="utf-8")
        print(f"{len(bundle['stories'])} grouped stories, {len(bundle['reads'])} deep reads, "
              f"{len(watch['videos'])} creator uploads, {len(following['items'])} following items")
        return

    shutil.copytree(WEB, DOCS, dirs_exist_ok=True)
    shutil.copy2(ROOT / "LICENSE", DOCS / "LICENSE")
    (DOCS / ".nojekyll").touch()
    (DOCS / "data").mkdir(exist_ok=True)

    out = DOCS / "data/bundle.json"
    out.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    (DOCS / "watch-art").mkdir(exist_ok=True)
    if not args.public:
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(store_thumbnail, watch["videos"]))
    (DOCS / "watch.json").write_text(json.dumps(watch, separators=(",", ":")), encoding="utf-8")
    if following is not None:
        (DOCS / "following.json").write_text(json.dumps(following, separators=(",", ":")), encoding="utf-8")
    edition = export_standalone.export(DOCS, DOCS / export_standalone.EDITION)

    size = edition.stat().st_size / 1048576
    print(f"docs/ built — {len(bundle['stories'])} stories, {len(bundle['reads'])} reads, "
          f"{len(watch['videos'])} videos, {edition.name} {size:.2f} MB")


if __name__ == "__main__":
    main()
