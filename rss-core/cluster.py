"""Group articles from different outlets into story clusters.

Dependency-free TF-IDF vectors over headline tokens (with summaries contributing
at a lower weight), inverted-index blocking on discriminative tokens, and
average-link agglomerative merging with time-span and state-court guards.
"""
import math
import re
import unicodedata
from collections import defaultdict

TOKEN_RE = re.compile(r"[^\W_]+(?:'[^\W_]+)*")

STOPWORDS = set("""
a about above after again against all am an and any are aren't as at be because been
before being below between both but by can cannot could couldn't did didn't do does
doesn't doing don't down during each few for from further had hadn't has hasn't have
haven't having he he'd he'll he's her here here's hers herself him himself his how
how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most
mustn't my myself no nor not of off on once only or other ought our ours ourselves out
over own same shan't she she'd she'll she's should shouldn't so some such than that
that's the their theirs them themselves then there there's these they they'd they'll
they're they've this those through to too under until up very was wasn't we we'd we'll
we're we've were weren't what what's when when's where where's which while who who's
whom why why's with won't would wouldn't you you'd you'll you're you've your yours
yourself yourselves
says said say saying new news report reports reported amid over back may might will
propose proposes proposed proposing
just like get gets got make makes made take takes taken first last one two three
year years day days week weeks month months time times today yesterday tomorrow
top best worst big biggest live update updates latest video watch photos opinion
analysis exclusive breaking heres whats trump's people man woman
""".split())

MAX_BLOCK_DF = 0.06
MIN_BLOCK_DF = 2
IDF_EXPONENT = 0.8
SIM_THRESHOLD = 0.36
MIN_SHARED = 2
MAX_GAP_DAYS = 6.0

_STATES = """Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|
Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|
Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|
Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|
North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|
South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|West Virginia|Wisconsin|Wyoming""".replace("\n", "")
_STATE_COURT = re.compile(
    rf"\b({_STATES})(?:['’]s)?\s+(?:(?:state|supreme|appellate|appeals|high)\s+)*courts?\b",
    re.IGNORECASE,
)


def state_court_jurisdiction(title):
    """Return the jurisdiction only when the headline identifies exactly one."""
    states = {match.group(1).lower() for match in _STATE_COURT.finditer(title)}
    return next(iter(states)) if len(states) == 1 else None


def tokenize(text):
    text = unicodedata.normalize("NFKC", text).casefold().replace("’", "'").replace("‘", "'")
    tokens = (t.removesuffix("'s") for t in TOKEN_RE.findall(text))
    return [t for t in tokens if t not in STOPWORDS and (len(t) > 2 or t.isdigit())]


def build_vectors(articles, summary_weight=0.35):
    """-> (vectors, df) where each vector is an L2-normalized {token: weight}."""
    raw = []
    df = defaultdict(int)
    for art in articles:
        counts = defaultdict(float)
        for tok in tokenize(art["title"]):
            counts[tok] += 1.0
        for tok in tokenize(art.get("summary") or ""):
            counts[tok] += summary_weight
        raw.append(counts)
        for tok in counts:
            df[tok] += 1

    n = max(len(articles), 1)
    vectors = []
    for counts in raw:
        vec = {}
        for tok, tf in counts.items():
            idf = math.log(1.0 + n / df[tok]) ** IDF_EXPONENT
            vec[tok] = math.log1p(tf) * idf
        norm = math.sqrt(sum(w * w for w in vec.values())) or 1.0
        vectors.append({t: w / norm for t, w in vec.items()})
    return vectors, df


def cosine(a, b):
    if len(a) > len(b):
        a, b = b, a
    return sum(w * b[t] for t, w in a.items() if t in b)


def candidate_pairs(articles, vectors, df):
    """Inverted-index blocking: only compare docs sharing a discriminative token."""
    n = len(articles)
    hi = max(MIN_BLOCK_DF + 1, int(n * MAX_BLOCK_DF))
    postings = defaultdict(list)
    for i, vec in enumerate(vectors):
        for tok in vec:
            if MIN_BLOCK_DF <= df[tok] <= hi:
                postings[tok].append(i)

    shared = defaultdict(int)
    for docs in postings.values():
        for a_idx in range(len(docs)):
            for b_idx in range(a_idx + 1, len(docs)):
                shared[(docs[a_idx], docs[b_idx])] += 1

    previous = {}
    for i in sorted(range(n), key=lambda k: articles[k].get("published_ts") or 0):
        title = " ".join(articles[i]["title"].casefold().split())
        if len(set(tokenize(title))) < MIN_SHARED:
            continue
        if title in previous:
            pair = tuple(sorted((previous[title], i)))
            shared[pair] = max(shared[pair], MIN_SHARED)
        previous[title] = i

    pairs = []
    for (i, j), count in shared.items():
        if count < MIN_SHARED:
            continue
        ti, tj = articles[i].get("published_ts"), articles[j].get("published_ts")
        if ti and tj and abs(ti - tj) > MAX_GAP_DAYS * 86400:
            continue
        sim = cosine(vectors[i], vectors[j])
        if sim >= SIM_THRESHOLD:
            pairs.append((sim, i, j))
    pairs.sort(reverse=True)
    return pairs


def _merge_centroids(a, b, size_a, size_b):
    out = defaultdict(float)
    for tok, w in a.items():
        out[tok] += w * size_a
    for tok, w in b.items():
        out[tok] += w * size_b
    norm = math.sqrt(sum(w * w for w in out.values())) or 1.0
    return {t: w / norm for t, w in out.items()}


def cluster(articles, threshold=SIM_THRESHOLD):
    """-> list of clusters, each a list of indices into `articles`."""
    if not articles:
        return []
    vectors, df = build_vectors(articles)
    pairs = candidate_pairs(articles, vectors, df)

    parent = list(range(len(articles)))
    centroid = [dict(v) for v in vectors]
    size = [1] * len(articles)
    earliest = [art.get("published_ts") or math.inf for art in articles]
    latest = [art.get("published_ts") or -math.inf for art in articles]
    jurisdictions = [state_court_jurisdiction(art["title"]) for art in articles]

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for sim, i, j in pairs:
        ri, rj = find(i), find(j)
        if ri == rj:
            continue
        if jurisdictions[ri] and jurisdictions[rj] and jurisdictions[ri] != jurisdictions[rj]:
            continue
        start = min(earliest[ri], earliest[rj])
        end = max(latest[ri], latest[rj])
        if end - start > MAX_GAP_DAYS * 86400:
            continue
        if cosine(centroid[ri], centroid[rj]) < threshold * 0.92:
            continue
        merged = _merge_centroids(centroid[ri], centroid[rj], size[ri], size[rj])
        big, small = (ri, rj) if size[ri] >= size[rj] else (rj, ri)
        parent[small] = big
        jurisdictions[big] = jurisdictions[ri] or jurisdictions[rj]
        earliest[big], latest[big] = start, end
        centroid[big] = merged
        size[big] = size[ri] + size[rj]

    groups = defaultdict(list)
    for idx in range(len(articles)):
        groups[find(idx)].append(idx)
    return sorted(groups.values(), key=len, reverse=True)


def centrality(articles, indices):
    """Rank a cluster's articles by how typical they are -> best headline first."""
    vectors, _ = build_vectors([articles[i] for i in indices])
    scores = []
    for pos, i in enumerate(indices):
        others = [v for k, v in enumerate(vectors) if k != pos]
        mean = sum(cosine(vectors[pos], o) for o in others) / len(others) if others else 1.0
        scores.append((mean, i))
    scores.sort(reverse=True)
    return [i for _, i in scores]
