"""Pass synthetic feed fields through the reader's real, offline projections."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import sys
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "reader"))
import public_edition
import watch_feed


def project(index, entry, now):
    title = entry["title"]
    description = entry.get("description", "")
    hours = entry.get("hours")
    published = (now - timedelta(hours=hours)).isoformat() if hours is not None else None
    if entry["type"] == "video":
        channel = "UC" + str(index).zfill(22)
        name = entry.get("source", "Open Studio")
        media = f'<media:content duration="{entry["duration"]}"/>' if "duration" in entry else ""
        xml = f"""<feed xmlns="http://www.w3.org/2005/Atom"
            xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
            <title>{escape(name)}</title><yt:channelId>{channel}</yt:channelId>
            <entry><yt:videoId>{index:011d}</yt:videoId><title>{escape(title)}</title>
            <published>{published or now.isoformat()}</published>
            <media:group>{media}<media:description>{escape(description)}</media:description></media:group>
            </entry></feed>"""
        feed = watch_feed.parse_feed(xml.encode(), channel)
        video, = feed["videos"]
        return {"video": video, "name": feed["name"]}

    def article(n, headline):
        source = entry.get("source", "The Ledger") if n == 0 else f"Outlet {n}"
        return dict(id=f"a{index}-{n}", title=headline, source=source, source_id=f"source{n}",
                    summary=description if n == 0 else "", published=published,
                    url=f"https://example.org/{index}/{n}")

    lead = article(0, title)
    if "alternatives" not in entry:
        return public_edition.headline(lead)
    articles = [lead] + [article(n, alt) for n, alt in enumerate(entry["alternatives"], 1)]
    return public_edition.public_story(dict(id=f"s{index:012d}", title=title, title_source=lead["source"],
                                            last_published=published, first_published=published,
                                            outlet_count=len(articles), article_count=len(articles),
                                            articles=articles))


if __name__ == "__main__":
    request = json.load(sys.stdin)
    clock = datetime.fromisoformat(request["now"])
    json.dump([project(i, row, clock) for i, row in enumerate(request["items"])], sys.stdout)
