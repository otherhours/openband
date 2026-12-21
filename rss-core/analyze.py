"""Turn article clusters into stories with coverage, blindspot, and ownership stats.

Blindspots compare coverage *rates* across responding outlets on each side
(not raw article counts), so an unbalanced source registry does not bias the
signal.
"""
from collections import Counter, defaultdict
from datetime import datetime, timezone

import cluster as clustering
import sources

FACTUALITY_SCORE = {"high": 1.0, "mostly-high": 0.75, "mixed": 0.45, "low": 0.1}

MIN_OUTLETS_FOR_BLINDSPOT = 5
BLINDSPOT_SILENT_RATE = 0.07
BLINDSPOT_LOUD_RATE = 0.12
BLINDSPOT_LOUD_OUTLETS = 3
BLINDSPOT_RATIO = 2.5
OWNER_CONCENTRATION = 0.30


def _camp(lean):
    if lean is None:
        return None
    return "left" if lean < 0 else ("right" if lean > 0 else "center")


def _rated(articles):
    return [a for a in articles if a.get("lean") is not None]


def pool_sizes(articles):
    """How many responding outlets per camp returned articles in this run."""
    live = defaultdict(set)
    for art in _rated(articles):
        live[_camp(art["lean"])].add(art["source_id"])
    return {camp: len(live[camp]) for camp in ("left", "center", "right")}


def _iso(ts):
    if not ts:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def build_story(articles, indices, pools, now_ts):
    members = [articles[i] for i in indices]
    ranked = clustering.centrality(articles, indices)

    # One entry per outlet so multi-section feeds do not double-count coverage.
    by_source = {}
    for i in ranked:
        by_source.setdefault(articles[i]["source_id"], articles[i])
    outlets = list(by_source.values())

    rated = _rated(outlets)
    bar = {slug: 0 for _, slug, _ in sources.BUCKETS}
    bar["unrated"] = 0
    for art in outlets:
        slug = art.get("lean_slug", "unrated")
        bar[slug] = bar.get(slug, 0) + 1
    total = len(rated)
    total_outlets = len(outlets)

    camp_counts = Counter(_camp(a["lean"]) for a in rated)
    rates = {camp: camp_counts[camp] / size if size else None for camp, size in pools.items()}

    def _silent(quiet, loud):
        return (
            rates[quiet] is not None
            and rates[loud] is not None
            and rates[quiet] <= BLINDSPOT_SILENT_RATE
            and rates[loud] >= BLINDSPOT_LOUD_RATE
            and camp_counts.get(loud, 0) >= BLINDSPOT_LOUD_OUTLETS
            and rates[loud] >= BLINDSPOT_RATIO * max(rates[quiet], 1e-6)
        )

    blindspot = None
    if total >= MIN_OUTLETS_FOR_BLINDSPOT:
        if _silent("right", "left"):
            blindspot = "right"
        elif _silent("left", "right"):
            blindspot = "left"

    owners = Counter(a["owner"] for a in outlets)
    top_owner, top_owner_n = owners.most_common(1)[0]
    concentration = top_owner_n / total_outlets

    def _lead_key(a):
        position = ranked.index(next(i for i in ranked if articles[i]["id"] == a["id"]))
        return (9 if a.get("lean") is None else abs(a["lean"]), position)

    lead = min(outlets, key=_lead_key)

    framing = []
    for _, slug, label in list(sources.BUCKETS) + [(None, "unrated", "Unrated")]:
        side = [a for a in outlets if a.get("lean_slug") == slug]
        if side:
            framing.append({
                "lean_slug": slug,
                "lean_label": label,
                "count": len(side),
                "article": side[0],
            })

    times = [a["published_ts"] for a in members if a.get("published_ts")]
    first_ts, last_ts = (min(times), max(times)) if times else (None, None)
    first_outlet = None
    if first_ts:
        first_outlet = min(
            (a for a in members if a.get("published_ts")),
            key=lambda a: a["published_ts"],
        )["source"]

    fact = [FACTUALITY_SCORE.get(a["factuality"], 0.5) for a in rated if a.get("factuality")]
    age_hours = ((now_ts - last_ts) / 3600.0) if last_ts else 48.0
    rank = total_outlets * (0.5 ** (max(age_hours, 0) / 36.0))

    return {
        "id": "s" + members[0]["id"][:12],
        "title": lead["title"],
        "title_source": lead["source"],
        "summary": next((a["summary"] for a in outlets if a.get("summary")), ""),
        "article_count": len(members),
        "outlet_count": total_outlets,
        "rated_count": total,
        "unrated_count": total_outlets - total,
        "bar": bar,
        "shares": {k: (v / total_outlets if total_outlets else 0) for k, v in bar.items()},
        "camp_counts": dict(camp_counts),
        "camp_rates": {k: round(v, 4) if v is not None else None for k, v in rates.items()},
        "skew": round(sum(a["lean"] for a in rated) / total, 3) if total else 0,
        "blindspot": blindspot,
        "factuality": round(sum(fact) / len(fact), 3) if fact else None,
        "owner_top": top_owner,
        "owner_top_count": top_owner_n,
        "owner_concentration": round(concentration, 3),
        "owner_flag": concentration >= OWNER_CONCENTRATION and top_owner_n >= 2,
        "owners": owners.most_common(),
        "countries": sorted({a["country"] for a in outlets}),
        "first_published": _iso(first_ts),
        "last_published": _iso(last_ts),
        "first_outlet": first_outlet,
        "rank": round(rank, 4),
        "framing": framing,
        "articles": sorted(
            outlets,
            key=lambda a: (9 if a.get("lean") is None else a["lean"], a["source"]),
        ),
    }


def analyze(articles, min_outlets=2):
    now_ts = datetime.now(timezone.utc).timestamp()
    pools = pool_sizes(articles)
    groups = clustering.cluster(articles)

    stories = []
    for indices in groups:
        if len({articles[i]["source_id"] for i in indices}) < min_outlets:
            continue
        stories.append(build_story(articles, indices, pools, now_ts))
    stories.sort(key=lambda s: -s["rank"])
    return stories, pools


def overview(articles, stories, pools, report):
    bar = {slug: 0 for _, slug, _ in sources.BUCKETS}
    bar["unrated"] = 0
    for art in articles:
        slug = art.get("lean_slug", "unrated")
        bar[slug] = bar.get(slug, 0) + 1
    owners = Counter(a["owner"] for a in articles)
    countries = Counter(a["country"] for a in articles)
    return {
        "generated": datetime.now(timezone.utc).isoformat(),
        "article_count": len(articles),
        "story_count": len(stories),
        "source_count": len(sources.SOURCES),
        "sources_ok": sum(1 for r in report if r["count"]),
        "sources_failed": [r["source"] for r in report if not r["count"]],
        "pools": pools,
        "bar": bar,
        "blindspots": {
            "left": sum(1 for s in stories if s["blindspot"] == "left"),
            "right": sum(1 for s in stories if s["blindspot"] == "right"),
        },
        "top_owners": owners.most_common(12),
        "top_countries": countries.most_common(12),
        "widest_story": max(stories, key=lambda s: s["outlet_count"])["title"] if stories else None,
    }
