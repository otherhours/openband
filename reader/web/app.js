/* Groundish News front end. No framework, no build step. */
"use strict";

const local = window.OpenbandLocal;
const BUCKETS = [
  ["left", "Left"], ["lean_left", "Lean Left"], ["center", "Center"],
  ["lean_right", "Lean Right"], ["right", "Right"],
  // Outlets found by search that aren't in the ratings registry. Counted and
  // shown, but never used to place a story on the spectrum.
  ["unrated", "Unrated"],
];
const LABEL = Object.fromEntries(BUCKETS);
const READS_KEY = "openband.groundish.reads.v1";
// The Python API assigns a prefix and twelve hex digits to each edition story.
function isEditionStoryId(id) {
  return typeof id === "string" && id.length === 13 &&
    (id.startsWith("s") || id.startsWith("q")) &&
    [...id.slice(1)].every(digit => "0123456789abcdef".includes(digit));
}

const state = { view: "stories", rendered: null, total: 0, meta: null, sources: null, page: 0, epoch: 0, readView: "stories" };
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};


/* Public and owner reads have distinct endpoints. The standalone Python
   server and portable editions can also use this reader without Astro. */
const Data = {
  mode: null,
  bundle: null,

  async loadEdition() {
    if (local) {
      const response = await fetch("/api/public/edition", { headers: { "X-Openband-Tags": "1" }, credentials: "omit", mode: "same-origin", redirect: "error"});
      if (!response.ok) throw Error("The public edition is unavailable. Please try again shortly.");
      const bundle = await response.json();
      local.validatePublic("news", bundle);
      this.bundle = bundle;
      return;
    }
    const response = this.mode === "hosted"
      ? await fetch("/api/reader/edition", { cache: "no-store", mode: "same-origin", redirect: "error" })
      : await fetch("data/bundle.json", { cache: "no-store" });
    if (this.mode === "hosted" && response.status === 401) location.search = "?signin=1";
    if (!response.ok) throw new Error("The edition is unavailable. Please try again shortly.");
    this.bundle = await response.json();
  },

  async init() {
    if (document.documentElement.hasAttribute("data-hosted")) {
      this.mode = "hosted";
      await this.loadEdition();
      return this.mode;
    }
    if (window.OpenbandSnapshot) {
      this.bundle = window.OpenbandSnapshot;
      this.mode = "snapshot";
      return this.mode;
    }
    try {
      const res = await fetch("api/meta", { cache: "no-store" });
      if ((res.ok || res.status === 503) && res.headers.get("content-type")?.includes("application/json")) {
        this.summaryAvailable = res.ok && (await res.json()).summary_available;
        this.mode = "server";
        return this.mode;
      }
    } catch (_) { /* no API here — fall through to the static bundle */ }
    this.mode = "static";
    await this.loadEdition();
    return this.mode;
  },

  async meta() {
    if (this.mode === "server") {
      const res = await fetch("api/meta");
      return res.ok ? res.json() : null;
    }
    return this.bundle.meta;
  },

  async reads() {
    if (this.mode !== "server") return this.bundle?.reads || [];
    const res = await fetch("api/reads");
    if (!res.ok) throw new Error("The reading desk is still gathering articles. Try again shortly.");
    return (await res.json()).reads;
  },

  async newsletters() {
    if (this.mode !== "server") return this.bundle.newsletters || [];
    const response = await fetch("api/newsletters");
    if (!response.ok) throw new Error("Couldn’t load the newsletters. Try again shortly.");
    return response.json();
  },

  async sources() {
    if (this.mode === "server") return (await fetch("api/sources")).json();
    return { sources: this.bundle.sources, meta: this.bundle.meta,
             buckets: BUCKETS.map(([slug, label]) => ({ slug, label })) };
  },

  details: new Map(),
  detailEdition: null,

  async story(id) {
    const mine = Added.all().find((s) => s.id === id);
    if (mine) return mine;
    if (this.mode !== "server") {
      const story = this.bundle?.stories.find(item => item.id === id);
      return story ? {...story, camp_pools: this.bundle.meta?.pools} : null;
    }
    if (!isEditionStoryId(id)) return null;
    const edition = state.meta?.generated;
    if (this.detailEdition !== edition) {
      this.detailEdition = edition;
      this.details = new Map();
    }
    const cache = this.details;
    if (!cache.has(id)) {
      const request = fetch("api/story/" + encodeURIComponent(id), { mode: "same-origin", redirect: "error" }).then(async response => {
        if (!response.ok) { cache.delete(id); return null; }
        return await response.json();
      }).catch(error => { cache.delete(id); throw error; });
      cache.set(id, request);
    }
    return cache.get(id);
  },

  /* Mirrors filter_stories() and _slim() in server.py so both modes agree. */
  async stories(params) {
    if (this.mode === "server") {
      const url = new URL(new Request("api/stories").url);
      for (const [key, value] of params) url.searchParams.append(key, value);
      const res = await fetch(url, { mode: "same-origin", redirect: "error" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || "request failed");
      // Stories added by search live in this browser, so they are merged in
      // whichever mode is serving the rest.
      // Merge stories added in this browser with any the pipeline pinned. They
      // use different id schemes, so dedupe on the query text instead; the local
      // copy wins because it is the fresher search.
      const q = (params.get("q") || "").trim().toLowerCase();
      const mine = Added.all().filter(story =>
        (!params.get("blindspot") || story.blindspot) &&
        (!q || [story.title, story.summary, ...story.articles.map(a => a.source)].join(" ").toLowerCase().includes(q)));
      const seen = new Set(mine.map((s) => (s.added_by || "").toLowerCase()));
      payload.stories = mine.concat(
        payload.stories.filter((s) => !seen.has((s.added_by || "\u0000").toLowerCase())));
      payload.total = payload.stories.length;
      return payload;
    }
    const q = (params.get("q") || "").trim().toLowerCase();
    const blindspot = params.get("blindspot") || "";
    const minOutlets = parseInt(params.get("min_outlets") || "2", 10);
    const sort = params.get("sort") || "rank";
    const limit = parseInt(params.get("limit") || "60", 10);

    const mine = Added.all();
    const claimed = new Set(mine.map((s) => (s.added_by || "").toLowerCase()));
    let out = mine
      .concat(this.bundle.stories.filter((s) => !claimed.has((s.added_by || "\u0000").toLowerCase())))
      .filter((s) => {
      // A story you went looking for is never filtered out for being small.
      if (!s.added_by && s.outlet_count < minOutlets) return false;
      if (blindspot === "any" && !s.blindspot) return false;
      if ((blindspot === "left" || blindspot === "right") && s.blindspot !== blindspot) return false;
      if (q) {
        const hay = (s.title + " " + (s.summary || "") + " " +
                     s.articles.map((a) => local ? a.source + " " + a.title : a.source).join(" ")).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const keys = {
      rank: (a, b) => b.rank - a.rank,
      outlets: (a, b) => b.outlet_count - a.outlet_count,
      newest: (a, b) => (b.last_published || "").localeCompare(a.last_published || ""),
      left: (a, b) => a.skew - b.skew,
      right: (a, b) => b.skew - a.skew,
    };
    out.sort(keys[sort] || keys.rank);
    // A story you went looking for outranks the feed: its rank is just its outlet
    // count, which would otherwise bury it beneath the day's big wire stories.
    out = out.filter((s) => s.added_by).concat(out.filter((s) => !s.added_by));

    return {
      meta: this.bundle.meta,
      total: out.length,
      stories: out.slice(0, limit).map((s) => local ? s : ({
        ...s,
        headlines: s.articles.map(a => ({id: a.id, title: a.title, source: a.source})),
        articles: undefined,
        framing: (s.framing || []).map((f) => ({
          lean_slug: f.lean_slug, lean_label: f.lean_label, count: f.count,
          id: f.article.id, title: f.article.title, source: f.article.source, url: f.article.url,
        })),
      })),
    };
  },
};

// One set of related articles and videos serves the whole edition.
let followupCatalog;
let catalogEdition;
function getFollowupCatalog() {
  const edition = state.meta?.generated || Data.bundle?.meta.generated;
  if (!followupCatalog || catalogEdition !== edition) {
    catalogEdition = edition;
    const reads = Data.reads().catch(() => []);
    const watch = window.OpenbandWatch.relatedFeed({
      hosted: Data.mode === "hosted",
      static: Boolean(local) || Data.mode === "static" || Data.mode === "snapshot",
      edition,
    }).catch(() => null);
    followupCatalog = Promise.all([reads, watch]).then(([reads, watch]) => ({reads, watch}));
  }
  if (!local?.enabled()) return followupCatalog;
  // Keep the cached catalog independent of preferences. Evaluate on use so
  // a freshly hidden video cannot reappear as a related recommendation.
  return followupCatalog.then(({ reads, watch }) => {
    const allowed = items => local.filterMedia(items).filter(row => !row.excluded).map(row => row.item);
    const articles = allowed(reads);
    if (!watch) return { reads: articles };
    const names = new Map(watch.channels.map(c => [c.id, c.name]));
    const videos = watch.videos.map(v => local.videoItem(v, names.get(v.channel_id)));
    const ids = new Set(allowed(videos).map(item => item.videoId));
    return { reads: articles, watch: { ...watch, videos: watch.videos.filter(v => ids.has(v.id)) } };
  });
}

/* ------------------------------------------------------------- utilities */
function ago(iso) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return mins + "m ago";
  const hrs = Math.round(mins / 60);
  if (hrs < 36) return hrs + "h ago";
  return Math.round(hrs / 24) + "d ago";
}
function pct(x) { return Math.round(x * 100) + "%"; }
function factLabel(score) {
  if (score >= 0.85) return ["high", "High factuality"];
  if (score >= 0.65) return ["", "Mostly high factuality"];
  if (score >= 0.4) return ["", "Mixed factuality"];
  return ["low", "Low factuality"];
}

/* ------------------------------------------------- reading-habit tracking */
function reads() {
  try { return JSON.parse(localStorage.getItem(READS_KEY)) || { leans: {}, outlets: {}, total: 0 }; }
  catch (_) { return { leans: {}, outlets: {}, total: 0 }; }
}
function recordRead(article) {
  if (local) {
    local.opened(article);
    return;
  }
  const data = reads();
  data.leans[article.lean_slug] = (data.leans[article.lean_slug] || 0) + 1;
  data.outlets[article.source] = (data.outlets[article.source] || 0) + 1;
  data.total += 1;
  try { localStorage.setItem(READS_KEY, JSON.stringify(data)); } catch (_) { /* Storage is optional. */ }
  if (state.view === "bias") renderBias();
}

/* -------------------------------------------------------------- bias bar */
function biasBar(bar, total) {
  const wrap = el("div", "biasbar");
  for (const [slug, label] of BUCKETS) {
    const n = bar[slug] || 0;
    if (!n) continue;
    const seg = el("span", "seg-" + slug);
    seg.style.width = (100 * n / total) + "%";
    seg.title = `${label}: ${n} outlet${n === 1 ? "" : "s"} (${pct(n / total)})`;
    wrap.appendChild(seg);
  }
  if (!wrap.children.length) wrap.appendChild(el("span", "seg-center")).style.width = "100%";
  return wrap;
}
function biasLegend(bar, total) {
  const wrap = el("div", "biaslegend");
  for (const [slug, label] of BUCKETS) {
    const n = bar[slug] || 0;
    if (!n) continue;
    const item = el("span");
    const swatch = el("i");
    swatch.style.background = `var(--${slug})`;
    item.appendChild(swatch);
    item.appendChild(el("b", null, pct(n / total)));
    item.appendChild(document.createTextNode(" " + label));
    wrap.appendChild(item);
  }
  return wrap;
}

/* ----------------------------------------------------------- story cards */
function blindspotCard(story) {
  const card = el("article", "story-line");
  const href = "#story/" + encodeURIComponent(story.id);
  const source = el("span", "headline-source", story.title_source);
  source.dataset.publisher = story.title_source;
  const heading = el("h2");
  const title = el("a", null, story.title);
  title.href = href;
  heading.appendChild(title);
  const meta = el("div", "headline-meta");
  const coverage = el("a", "coverage-link", story.outlet_count + (story.outlet_count === 1 ? " outlet" : " outlets"));
  coverage.href = "#compare/" + encodeURIComponent(story.id);
  coverage.setAttribute("aria-label", "Compare coverage of " + story.title);
  meta.append(source, el("span", "meta-dot", "·"), coverage);
  if (story.blindspot) meta.append(el("span", "quiet-side", "Less coverage on the " + story.blindspot));
  card.append(meta, heading);
  if (story.blindspot) card.appendChild(coverageEvidence(story, state.meta?.pools));
  if (story.added_by && Added.all().some(s => s.id === story.id)) {
    const drop = el("button", "btn ghost", "Remove from this edition");
    drop.addEventListener("click", () => { Added.remove(story.id); show(state.view); });
    card.appendChild(drop);
  }
  return card;
}

/* ------------------------------------------------- adding a story by search
   The feed list is a fixed set of front pages, so a story they didn't carry
   cannot appear however widely it was reported. This searches GDELT's global
   news index instead — free, no key, and reachable from a browser because it
   sends `Access-Control-Allow-Origin: *`. Google News RSS does not, which is
   why it can't be used here.

   GDELT asks for no more than one request every five seconds per IP — nothing a
   person clicking a button will approach — and answers a breach with plain text
   rather than JSON, so a non-JSON body is treated as an error.

   Domains in the ratings registry keep their lean; everything else is kept but
   marked unrated and left out of the bias bar, because we have no basis for
   placing it. This mirrors gdelt.py on the Python side. */
const ADDED_STORE = "openband.groundish.added.v1";
const GDELT_ENDPOINT = "https://api.gdeltproject.org/api/v2/doc/doc";

const Added = {
  all() {
    if (local) return [];
    try { return JSON.parse(localStorage.getItem(ADDED_STORE)) || []; }
    catch (_) { return []; }
  },
  save(list) {
    try { localStorage.setItem(ADDED_STORE, JSON.stringify(list)); } catch (_) {}
  },
  add(story) {
    const list = this.all().filter((s) => s.id !== story.id);
    list.unshift(story);
    this.save(list);
  },
  remove(id) { this.save(this.all().filter((s) => s.id !== id)); },
};

function ratedDomains() {
  const sources = (Data.bundle && Data.bundle.sources) || state.sourceList || [];
  const map = {};
  for (const source of sources) {
    for (const url of source.urls || []) {
      let feed;
      try { feed = new URL(url); } catch { continue; }
      let host = feed.hostname;
      if (host === "news.google.com") {
        const terms = (feed.searchParams.get("q") || "").split(/\s+/);
        host = terms.find(term => term.startsWith("site:"))?.slice(5).toLowerCase() || "";
      }
      host = host.replace(/^(www|rss|feeds?|api|moxie|search|chaski|feedx|m)\./, "");
      if (host && !(host in map)) map[host] = source;
    }
  }
  return map;
}

const GDELT_MIN_GAP = 6000;        // GDELT allows one request every five seconds
let lastSearchAt = 0;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function isRateLimited(status, body) {
  return status === 429 || /limit requests|one every 5 seconds/i.test(body);
}

/* GDELT rate-limits by IP, and the allowance is shared by everyone on the same
   connection, so a burst from one machine locks out the whole network for a
   while. Requests are spaced client-side and a refusal is retried with backoff
   rather than surfaced as a dead end. */
async function searchNews(query, onStatus = () => {}) {
  const gap = GDELT_MIN_GAP - (Date.now() - lastSearchAt);
  if (gap > 0) {
    onStatus(`Waiting ${Math.ceil(gap / 1000)}s — one search every 5 seconds…`);
    await sleep(gap);
  }

  const url = new URL(GDELT_ENDPOINT);
  url.search = "mode=artlist&maxrecords=60&format=json&sort=datedesc&timespan=7d";
  url.searchParams.set("query", query);

  const attempts = 4;
  for (let attempt = 0; attempt < attempts; attempt++) {
    lastSearchAt = Date.now();
    let res, body;
    try {
      res = await fetch(url, { credentials: "omit", redirect: "error" });
      body = await res.text();
    } catch (err) {
      throw new Error("Could not reach GDELT — check your connection. (" + err.message + ")");
    }
    try {
      return JSON.parse(body).articles || [];
    } catch (_) {
      // A refusal comes back as prose, not JSON.
      if (isRateLimited(res.status, body) && attempt < attempts - 1) {
        const wait = 8 * (attempt + 1);
        onStatus(`Rate limited — retrying in ${wait}s (attempt ${attempt + 2} of ${attempts})…`);
        await sleep(wait * 1000);
        continue;
      }
      if (isRateLimited(res.status, body)) {
        throw new Error(
          "GDELT is rate-limiting this network. It allows one search every five " +
          "seconds per IP address, shared by everyone on your connection. " +
          "Give it a minute and try again.");
      }
      throw new Error(body.trim().slice(0, 180) || `HTTP ${res.status}`);
    }
  }
  return [];
}

// GDELT uses UTC timestamps in YYYYMMDDTHHMMSSZ format.
function parseSeenDate(stamp) {
  if (typeof stamp !== "string" || stamp.length !== 16 || stamp[8] !== "T" || stamp[15] !== "Z") return null;
  const iso = stamp.slice(0, 4) + "-" + stamp.slice(4, 6) + "-" + stamp.slice(6, 11) +
    ":" + stamp.slice(11, 13) + ":" + stamp.slice(13, 15) + ".000Z";
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString() === iso ? date : null;
}

/* Rows -> articles, mirroring to_articles() in gdelt.py. */
function toArticles(rows, query) {
  const rated = ratedDomains();
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const url = row.url || "";
    const title = (row.title || "").split(/\s+/).join(" ").trim();
    if (!url || title.length < 15 || seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());

    const host = (row.domain || "").toLowerCase()
      .replace(/^(www|rss|feeds?|api|moxie|search|chaski|feedx|m)\./, "");
    const source = rated[host];
    const when = parseSeenDate(row.seendate);
    out.push({
      id: url.toLowerCase().slice(-16),
      title, summary: "", url,
      published: when ? when.toISOString() : null,
      published_ts: when ? when.getTime() / 1000 : null,
      source_id: source ? source.id : "gdelt:" + host,
      source: source ? source.name : host,
      lean: source ? source.lean : null,
      lean_slug: source ? source.lean_slug : "unrated",
      lean_label: source ? source.lean_label : "Unrated",
      factuality: source ? source.factuality : "unrated",
      owner: source ? source.owner : host,
      country: source ? source.country : (row.sourcecountry || "?"),
      rated: Boolean(source),
      added_by: query,
    });
  }
  return out;
}

/* A compact counterpart to analyze.single_story(). The query already defines the
   story, so nothing is clustered — the whole result set is one story. */
function buildStory(articles, query) {
  const bySource = new Map();
  for (const article of articles) {
    if (!bySource.has(article.source_id)) bySource.set(article.source_id, article);
  }
  const outlets = [...bySource.values()];
  const rated = outlets.filter((a) => a.lean !== null);

  const bar = {};
  for (const [slug] of BUCKETS) bar[slug] = 0;
  for (const a of outlets) bar[a.lean_slug] = (bar[a.lean_slug] || 0) + 1;

  const owners = {};
  for (const a of outlets) owners[a.owner] = (owners[a.owner] || 0) + 1;
  const ownerList = Object.entries(owners).sort((x, y) => y[1] - x[1]);

  const framing = [];
  for (const [slug, label] of BUCKETS) {
    const side = outlets.filter((a) => a.lean_slug === slug);
    if (side.length) {
      framing.push({ lean_slug: slug, lean_label: label, count: side.length,
                     article: side[0] });
    }
  }

  const times = articles.map((a) => a.published_ts).filter(Boolean);
  const lead = rated.find((a) => a.lean === 0) || rated[0] || outlets[0];
  const scale = { high: 1, "mostly-high": 0.75, mixed: 0.45, low: 0.1 };
  const factScores = rated.map((a) => (a.factuality in scale ? scale[a.factuality] : 0.5));
  let hash = 7;
  for (const ch of query.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) | 0;

  return {
    id: "q" + Math.abs(hash).toString(16),
    title: lead ? lead.title : query,
    title_source: lead ? lead.source : "",
    summary: "",
    consensus: null,
    added_by: query,
    article_count: articles.length,
    outlet_count: outlets.length,
    rated_count: rated.length,
    unrated_count: outlets.length - rated.length,
    bar,
    shares: {},
    camp_rates: { left: 0, center: 0, right: 0 },
    skew: rated.length
      ? Math.round((rated.reduce((t, a) => t + a.lean, 0) / rated.length) * 1000) / 1000
      : 0,
    // A blindspot compares coverage rates across the whole polled pool; a single
    // search has no pool to compare against, so it abstains.
    blindspot: null,
    factuality: factScores.length
      ? factScores.reduce((a, b) => a + b, 0) / factScores.length : null,
    owner_top: ownerList.length ? ownerList[0][0] : "",
    owner_top_count: ownerList.length ? ownerList[0][1] : 0,
    owner_concentration: ownerList.length ? ownerList[0][1] / outlets.length : 0,
    owner_flag: false,
    owners: ownerList,
    countries: [...new Set(outlets.map((a) => a.country))].sort(),
    first_published: times.length ? new Date(Math.min(...times) * 1000).toISOString() : null,
    last_published: times.length ? new Date(Math.max(...times) * 1000).toISOString() : null,
    first_outlet: lead ? lead.source : null,
    rank: outlets.length,
    framing,
    articles: outlets.sort((a, b) =>
      (a.lean === null ? 9 : a.lean) - (b.lean === null ? 9 : b.lean)),
  };
}

/* --------------------------------------------------- on-demand LLM summaries
   Summaries are written when someone asks for one, not for all 200 stories up
   front — Gemini's free tier allows only ~20 requests per model per day.

   The key is never in this repository. On a static host the visitor supplies
   their own and it lives in their browser's localStorage; when server.py is
   serving, the key stays server-side and the browser just asks /api/summarize.
   Either way, if every model's quota is spent the story keeps the summary that
   summarize.py already produced, with a note saying why. */
const KEY_STORE = "openband.groundish.gemini_key";
const SUMMARY_STORE = "openband.groundish.summaries.v1";
const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/";

const Keys = {
  get() { try { return localStorage.getItem(KEY_STORE) || ""; } catch (_) { return ""; } },
  set(value) {
    try {
      if (value) localStorage.setItem(KEY_STORE, value);
      else localStorage.removeItem(KEY_STORE);
    } catch (_) { /* private browsing */ }
  },
};

const Written = {
  all() {
    try { return JSON.parse(localStorage.getItem(SUMMARY_STORE)) || {}; }
    catch (_) { return {}; }
  },
  get(id) { return this.all()[id] || null; },
  set(id, entry) {
    const all = this.all();
    all[id] = entry;
    try { localStorage.setItem(SUMMARY_STORE, JSON.stringify(all)); } catch (_) {}
  },
};

/* Can this page write a summary at all? */
function canGenerate() {
  return Data.mode === "server" ? Data.summaryAvailable : Boolean(Keys.get());
}

/* Mirrors build_prompt() in llm_summary.py. */
function buildPrompt(story) {
  const seen = new Set();
  const lines = [];
  for (const article of story.articles || []) {
    if (seen.has(article.source_id)) continue;
    seen.add(article.source_id);
    lines.push(`[${article.lean_label}] ${article.source}: ${article.title}`);
    if (lines.length >= 26) break;
  }
  return "Headlines for one story:\n\n" + lines.join("\n");
}

async function callGemini(model, prompt, system, key) {
  const res = await fetch(GEMINI_ENDPOINT + encodeURIComponent(model) + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 8000 },
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (payload.error && payload.error.message) || `HTTP ${res.status}`;
    const err = new Error(message);
    err.quota = res.status === 429 || /quota|exhausted/i.test(message);
    throw err;
  }
  const text = (((payload.candidates || [])[0] || {}).content?.parts || [])
    .map((part) => part.text || "").join(" ").trim();
  if (!text) throw new Error("empty response");
  return text;
}

/* -> {text, model} or throws. Walks the model chain so a spent daily quota on
   one model moves to the next instead of failing outright. */
async function writeSummary(storyId) {
  const story = await Data.story(storyId);
  if (!story) throw new Error("story not found");

  if (Data.mode === "server") {
    if (!isEditionStoryId(story.id)) throw new Error("The server can only summarize stories in its edition.");
    const url = new URL(new Request("api/summarize").url);
    url.searchParams.set("id", story.id);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      mode: "same-origin",
      redirect: "error",
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
    return { text: payload.text, model: payload.model };
  }

  const key = Keys.get();
  if (!key) throw new Error("no Gemini key set");
  const system = Data.bundle.prompt;
  const models = Data.bundle.models || ["gemini-3.6-flash"];
  const prompt = buildPrompt(story);

  let last = null;
  for (const model of models) {
    try {
      return { text: await callGemini(model, prompt, system, key), model };
    } catch (err) {
      last = err;
      if (!err.quota) break;      // a real error: stop walking the chain
    }
  }
  throw last || new Error("all models unavailable");
}

function optionalSummary(story) {
  const written = Written.get(story.id);
  if (!written?.text && !canGenerate()) return null;
  const box = el("details", "reader-summary");
  box.appendChild(el("summary", null, "AI summary"));
  const body = el("div");
  box.appendChild(body);
  const paint = entry => {
    body.replaceChildren(el("p", null, entry.text), el("p", "reader-credit", "Generated by " + (entry.model || "AI") + " from this edition’s coverage."));
  };
  if (written?.text) {
    paint(written);
    return box;
  }
  const button = el("button", "btn ghost", "Generate summary");
  const status = el("p", "reader-credit");
  status.setAttribute("role", "status");
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Writing summary…";
    try {
      const entry = await writeSummary(story.id);
      Written.set(story.id, entry);
      paint(entry);
    } catch (error) {
      status.textContent = "Couldn’t generate a summary. " + error.message.slice(0, 90);
      button.disabled = false;
    }
  });
  body.append(button, status);
  return box;
}

function coverageEvidence(story, pools) {
  const evidence = window.OpenbandCoverage.blindspotEvidence(story, pools);
  return el("p", "coverage-evidence", evidence || "Responding-outlet counts are unavailable for this story.");
}

const publicationFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC",
});

function publicationTime(article) {
  const stamp = Date.parse(article.published);
  if (!Number.isFinite(stamp)) return el("span", "publication-time", "Time unavailable");
  const time = el("time", "publication-time", publicationFormat.format(stamp) + " UTC");
  time.dateTime = new Date(stamp).toISOString();
  return time;
}

function headlineGroup(group, label, storyId) {
  const box = el("section", "headline-group");
  const count = group.outlets.length;
  box.appendChild(el("h3", null, label + " · " + count + (count === 1 ? " outlet" : " outlets")));
  box.appendChild(el("blockquote", null, group.article.title));
  const sources = el("div", "wording-sources");
  for (const article of group.outlets) {
    if (sources.childElementCount) sources.appendChild(document.createTextNode(", "));
    if (local) {
      const link = sourceLink(article.url, article.source);
      if (link) {
        link.addEventListener("click", () => recordRead(article));
        sources.append(link);
      }
    } else if (article.id) {
      const link = el("a", null, article.source);
      link.href = "#story/" + encodeURIComponent(storyId) + "/" + encodeURIComponent(article.id);
      sources.appendChild(link);
    } else {
      sources.appendChild(el("span", null, article.source));
    }
  }
  if (local && count === 1) sources.append(publicationTime(group.article));
  box.appendChild(sources);
  return box;
}

function headlineComparison(story, selected, title) {
  const section = el("section", "headline-comparison");
  const heading = el("h2", null, "How outlets headlined it");
  heading.id = "coverage-heading";
  heading.tabIndex = -1;
  section.appendChild(heading);
  const {lead, alternate, remaining} = window.OpenbandCoverage.compare(story, selected);
  if (!lead) return section;
  section.appendChild(headlineGroup(lead, lead.outlets.length > 1 ? "Shared wording" : "Lead headline", story.id));
  if (title) section.querySelector("blockquote").replaceWith(title);
  if (alternate) section.appendChild(headlineGroup(alternate, "Another headline", story.id));
  if (local && alternate) {
    const toggle = el("button", "word-toggle", "Highlight different words");
    toggle.setAttribute("aria-pressed", "false");
    toggle.onclick = () => {
      const on = toggle.getAttribute("aria-pressed") !== "true";
      toggle.setAttribute("aria-pressed", String(on));
      toggle.textContent = on ? "Hide highlights" : "Highlight different words";
      const second = section.querySelector("blockquote");
      for (const [target, other] of [[title, second], [second, title]]) {
        const parts = window.OpenbandCoverage.distinctWords(target.textContent, other.textContent);
        target.replaceChildren(...parts.map(part => on && part.distinct ? el("mark", null, part.text) : part.text));
      }
    };
    heading.after(toggle);
  }
  if (remaining.length) {
    const more = el("details", "comparison-detail more-wordings");
    more.appendChild(el("summary", null, "More headline wordings (" + remaining.length + ")"));
    for (const group of remaining) more.appendChild(headlineGroup(group, group.outlets.length > 1 ? "Shared wording" : "Headline", story.id));
    section.appendChild(more);
  }
  return section;
}

/* ----------------------------------------------------------- reading pages */
let readerRevision = 0;

function readerLink(label, href) {
  const link = el("a", "reading-action", label);
  link.href = href;
  return link;
}

function sourceLink(address, label) {
  if (!address) return null;
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  const link = el("a", "reader-source-link", label + " ↗");
  link.href = url.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function publisherLink(article) {
  const link = sourceLink(article?.text_source === "publisher" ? article.text_url : article?.url, "Read at " + (article?.source || "publisher"));
  if (link && article?.lean_slug) link.addEventListener("click", () => recordRead(article));
  return link;
}

function readerDate(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Date(value).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"});
}

function reportByline(article, report) {
  const parts = [article?.source, readerDate(article?.published)];
  if (report.kind === "excerpt" && report.source === article?.source) parts.push("Excerpt");
  if (report.kind === "article") {
    if (article?.text_source === "feed") parts.push("Feed text");
    if (["Archive.today", "Wayback Machine"].includes(article?.text_source)) parts.push("Via " + article.text_source);
    const words = report.paragraphs.join(" ").split(/\s+/).length;
    if (words >= 225) parts.push(Math.ceil(words / 225) + " min read");
  }
  return parts.filter(Boolean).join(" · ");
}

function readerHeader(kind, title, byline) {
  const body = $("#reader-content");
  body.replaceChildren();
  body.dataset.kind = kind;
  $("#reader-tools").replaceChildren();
  const header = el("header", "reader-header");
  const copy = el("div", "reader-head-copy");
  if (byline) copy.appendChild(el("p", "reader-byline", byline));
  const heading = el("h1", null, title);
  heading.id = "reader-title";
  heading.tabIndex = -1;
  copy.appendChild(heading);
  header.appendChild(copy);
  if (kind === "story" || kind === "read") {
    const art = el("div", "reader-art lineup-cover");
    art.dataset.art = window.OpenbandLineup.topicOf({title});
    art.setAttribute("aria-hidden", "true");
    header.appendChild(art);
  }
  body.appendChild(header);
  return heading;
}

function showReadingError(message, retry) {
  const heading = readerHeader("error", message);
  if (retry) {
    const button = el("button", "btn", "Try again");
    button.addEventListener("click", route, {once: true});
    $("#reader-content").appendChild(button);
  }
  readerReady(heading);
}

function appendReport(story, article, report) {
  const prose = el("div", "reader-prose");
  if (report.paragraphs.length && report.source && (report.kind === "consensus" || report.source !== (article?.source || story?.title_source))) {
    prose.appendChild(el("p", "reader-credit", "From " + report.source));
  }
  for (const paragraph of report.paragraphs) prose.appendChild(el("p", null, paragraph));
  if (!local && report.kind === "headline") {
    prose.appendChild(el("p", "reader-credit", (article?.source || "The publisher") + " supplied only a headline for this edition."));
  }
  const original = publisherLink(article);
  if (original) prose.appendChild(original);
  if (["Archive.today", "Wayback Machine"].includes(article?.text_source)) {
    const capture = sourceLink(article.text_url, "Archived copy");
    if (capture) prose.append(" · ", capture);
  }
  if (report.context.length) {
    const context = el("section", "reader-context");
    context.appendChild(el("h2", null, "More reporting"));
    for (const item of report.context) {
      context.appendChild(el("p", "reader-credit", item.source));
      if (item.articleId && item.title && story) {
        const heading = el("h3", "reader-context-title");
        heading.appendChild(readerLink(item.title, "#story/" + encodeURIComponent(story.id) + "/" + encodeURIComponent(item.articleId)));
        context.appendChild(heading);
      }
      context.appendChild(el("p", null, item.text));
    }
    prose.appendChild(context);
  }
  if (!local && story) {
    const summary = optionalSummary(story);
    if (summary) prose.appendChild(summary);
  }
  $("#reader-content").appendChild(prose);
}

async function openDeepRead(id) {
  const revision = ++readerRevision;
  const reads = await Data.reads();
  const article = reads.find(item => item.id === id) || await window.OpenbandSaves.story(id);
  if (revision !== readerRevision) return;
  if (!article || article.articles) return showReadingError("This article is no longer in the edition.");
  const report = window.OpenbandStoryText.compose(null, article);
  const heading = readerHeader("read", article.title, reportByline(article, report));
  $("#reader-tools").appendChild(window.OpenbandSaves.button(article));
  appendReport(null, article, report);
  readerReady(heading);
}

async function openStory(id, compare, articleId, snapshot) {
  const revision = ++readerRevision;
  const current = !snapshot && await Data.story(id);
  const story = current || await window.OpenbandSaves.story(id);
  if (revision !== readerRevision) return;
  if (!story || !Array.isArray(story.articles)) return showReadingError(snapshot
    ? "This saved copy isn’t in this browser." : "This story is no longer in the edition.");
  const encodedId = encodeURIComponent(id);
  const count = story.outlet_count;
  const outlets = count + (count === 1 ? " outlet" : " outlets");
  if (local) {
    local.opened(story);
    const selected = story.articles.find(article => article.id === articleId) ||
      story.articles.find(article => article.title === story.title) || story.articles[0];
    const savedDate = !current && readerDate(new Date(local.get("save:" + id)?.saved));
    const heading = readerHeader("compare", selected.title, savedDate
      ? "Saved on " + savedDate + " · " + outlets : "Coverage from " + outlets);
    document.getElementById("reader-tools").appendChild(window.OpenbandSaves.button(story));
    const coverage = el("div", "reader-comparison");
    appendCoverage(coverage, story, selected, heading, current ? Data.bundle.sources : null);

    coverage.append(local.feedback(story));
    document.getElementById("reader-content").appendChild(coverage);
    readerReady(heading);
    return;
  }
  if (compare) {
    const heading = readerHeader("compare", story.title, ["Coverage from " + outlets, ...(story.countries || [])].join(" · "));
    $("#reader-tools").append(window.OpenbandSaves.button(story), readerLink("Read story", "#story/" + encodedId));
    const coverage = el("div", "reader-comparison");
    appendCoverage(coverage, story);
    $("#reader-content").appendChild(coverage);
    readerReady(heading);
    return;
  }
  const selected = window.OpenbandStoryText.selectArticle(story, articleId);
  if (articleId && !selected) return showReadingError("This outlet’s report is no longer in the edition.");
  const article = selected || {source: story.title_source, title: story.title};
  const report = window.OpenbandStoryText.compose(story, article, {sourceOnly: Boolean(articleId)});
  const heading = readerHeader("story", article.title, reportByline(article, report));
  $("#reader-tools").append(window.OpenbandSaves.button(story), readerLink("Compare " + outlets, "#compare/" + encodedId));
  appendReport(story, article, report);
  const followup = el("div", "reader-followup");
  $("#reader-content").appendChild(followup);
  window.OpenbandEditorial.renderFollowup(followup, story, getFollowupCatalog());
  readerReady(heading);
}

function listedOwners(story, sources) {
  const details = el("details", "comparison-detail listed-owners");
  details.append(el("summary", null, "Who owns these outlets?"));
  const groups = window.OpenbandCoverage.ownerGroups(story, sources);
  const note = groups
    ? "These listings come from Openband’s source directory. Ownership can change, and outlets may share reporting across companies."
    : "Only the owner counts recorded with this story are available. They don’t identify which outlet belongs to each owner.";
  details.append(el("p", null, note));
  const list = el("dl");
  for (const [name, count] of story.owners) {
    const row = el("div");
    row.append(el("dt", null, name || "Unknown owner"),
      el("dd", null, groups ? groups.get(name).join(" · ") : count + (count === 1 ? " outlet" : " outlets")));
    list.append(row);
  }
  if (!story.owners.length) return el("p", "story-meta", "No ownership data available.");
  details.append(list);
  const link = el("a", null, "Explore the current source directory");
  link.href = "#sources";
  details.append(link);
  return details;
}

function appendCoverage(body, story, selected, heading, sources) {
  body.appendChild(headlineComparison(story, selected, heading));
  if (local) {
    body.append(coverageFacts(story), distribution(story));
  } else {
    body.appendChild(el("h2", null, "Outlets by publisher rating"));
    body.appendChild(biasBar(story.bar, story.outlet_count));
    body.appendChild(biasLegend(story.bar, story.outlet_count));
    if (story.blindspot) body.appendChild(coverageEvidence(story, story.camp_pools));
  }

  const coverage = el("details", "comparison-detail");
  coverage.appendChild(el("summary", null, local
    ? "Coverage timeline · " + story.outlet_count + (story.outlet_count === 1 ? " outlet" : " outlets")
    : "All " + story.outlet_count + " outlets"));
  if (local) {
    coverage.classList.add("coverage-timeline");
    coverage.append(el("p", "story-meta", "One headline per outlet, ordered by feed publication time. Times may reflect updates. The earliest entry here may not be the original report."));
  }
  body.appendChild(coverage);
  const ordered = local ? window.OpenbandCoverage.chronology(story.articles) : story.articles;
  for (const article of ordered) {
    const row = el("div", "outlet-row");
    if (local) row.append(publicationTime(article));
    const tag = el("span", "outlet-tag");
    const swatch = el("i");
    swatch.style.background = `var(--${article.lean_slug})`;
    swatch.title = article.lean_label;
    tag.appendChild(swatch);
    tag.appendChild(document.createTextNode(article.source));
    row.appendChild(tag);

    const link = el("a", null, article.title);
    if (article.id && article.paragraphs?.length) {
      link.href = "#story/" + encodeURIComponent(story.id) + "/" + encodeURIComponent(article.id);
    } else {
      link.href = article.url || "#";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    link.addEventListener("click", () => recordRead(article));
    row.appendChild(link);
    if (!local) row.appendChild(el("span", "when", ago(article.published)));
    coverage.appendChild(row);
  }

  if (local) {
    body.append(listedOwners(story, sources));
    return;
  }
  const ownership = el("details", "comparison-detail");
  ownership.appendChild(el("summary", null, "Who owns this coverage"));
  body.appendChild(ownership);
  const shared = story.owners.filter(([, count]) => count > 1);
  const solo = story.owners.length - shared.length;
  if (!shared.length) {
    ownership.appendChild(el("p", "story-meta",
      "No shared parent company appears in the available ownership records."));
  } else {
    const table = el("table", "owners");
    const widest = shared[0][1];
    for (const [name, count] of shared) {
      const tr = el("tr");
      tr.appendChild(el("td", null, name));
      const cell = el("td");
      const meter = el("div", "meter");
      meter.style.width = (100 * count / widest) + "%";
      cell.appendChild(meter);
      tr.appendChild(cell);
      tr.appendChild(el("td", null, `${count} outlets · ${pct(count / story.outlet_count)}`));
      table.appendChild(tr);
    }
    ownership.appendChild(table);
    if (solo) {
      ownership.appendChild(el("p", "story-meta",
        `Plus ${solo} outlet${solo === 1 ? "" : "s"} with no shared parent company listed.`));
    }
  }

}

/* ------------------------------------------------------------- the views */
function loading(message) {
  const wrap = el("div", "empty");
  wrap.appendChild(el("div", "spinner"));
  wrap.appendChild(el("p", null, message));
  return wrap;
}

function coverageFacts(story) {
  const facts = el("dl", "coverage-facts");
  function add(label, text) {
    const item = el("div");
    item.append(el("dt", null, label), el("dd", null, text));
    facts.append(item);
  }
  const {lead, alternate, remaining} = window.OpenbandCoverage.compare(story);
  const groups = [lead, alternate, ...remaining].filter(Boolean);
  const shared = groups.filter(group => group.outlets.length > 1);
  const repeated = shared.reduce((count, group) => count + group.outlets.length, 0);
  add("Headline wording", groups.length + (groups.length === 1 ? " distinct headline. " : " distinct headlines. ") +
    (repeated ? repeated + " outlets share wording with at least one other outlet." : "Each outlet used different wording."));
  if (story.countries.length) {
    const names = new Intl.DisplayNames(["en"], {type: "region"});
    add("Publisher locations", story.countries.map(code =>
      /^[A-Z]{2}$/.test(code) ? names.of(code === "UK" ? "GB" : code) : code).join(", "));
  }
  const largest = story.owners.slice().sort((a, b) => b[1] - a[1])[0];
  if (largest) add("Ownership", largest[1] > 1 ?
    largest[0] + " is listed for " + largest[1] + " of the " + story.outlet_count + " outlets." :
    "No listed parent company owns multiple outlets here.");
  const reach = window.OpenbandCoverage.blindspotEvidence(story, story.camp_pools);
  if (reach) add(story.blindspot ? "Less coverage on the " + story.blindspot : "Coverage by side", reach);
  if (story.outlet_count > 1) add("Check the sources",
    "Different headlines or owners can still point to the same reporting. Compare the bylines and look for a shared wire service or original source.");
  return facts;
}

function distribution(story) {
  const panel = el("section", "ratings");
  const help = el("details", "ratings-help");
  help.append(el("summary", null, "How ratings work"), el("p", null,
    "Each outlet counts once. Labels estimate the publisher’s overall political leaning. Individual articles can differ. Select a segment to see the outlets in it."));
  const method = el("a", null, "Read the method");
  method.href = "#about";
  help.append(method);
  const bar = el("div", "rating-segments");
  const legend = el("div", "rating-legend");
  const details = el("p", "rating-outlets");
  details.setAttribute("role", "status");
  const controls = [];
  for (const [slug, label] of BUCKETS) {
    const count = story.bar[slug];
    if (!count) continue;
    const percent = pct(count / story.outlet_count);
    const labelText = label + " · " + count + (count === 1 ? " outlet" : " outlets") + " · " + percent;
    const segment = el("button", "seg-" + slug);
    segment.style.width = (100 * count / story.outlet_count) + "%";
    segment.title = labelText;
    // The larger, labeled legend provides the same keyboard action.
    segment.tabIndex = -1;
    const key = el("button", null, percent + " " + label);
    key.prepend(el("i", "seg-" + slug));
    for (const control of [segment, key]) {
      controls.push(control);
      control.setAttribute("aria-label", labelText);
      control.setAttribute("aria-pressed", "false");
      control.onclick = () => {
        const on = control.getAttribute("aria-pressed") !== "true";
        for (const button of controls) button.setAttribute("aria-pressed", String(on && (button === segment || button === key)));
        const names = story.articles.filter(article => (article.lean_slug || "unrated") === slug).map(article => article.source);
        details.textContent = on ? label + " · " + names.join(", ") : "";
      };
    }
    bar.append(segment);
    legend.append(key);
  }
  panel.append(el("strong", "rating-label", "Outlets by publisher rating"), help, bar, legend, details);
  return panel;
}

async function renderStories(onlyBlindspots) {
  const epoch = state.epoch;
  const view = $("#view");
  view.replaceChildren(loading("Gathering stories…"));
  const params = new URLSearchParams({
    q: onlyBlindspots ? "" : $("#q").value, sort: onlyBlindspots ? "rank" : $("#sort").value,
    layout: "edition",
    min_outlets: onlyBlindspots ? "2" : $("#min_outlets").value, limit: String(Number.MAX_SAFE_INTEGER),
  });
  if (onlyBlindspots) params.set("blindspot", "any");
  let payload;
  for (let attempt = 0; epoch === state.epoch; attempt++) {
    try {
      payload = await Data.stories(params);
      break;
    } catch (error) {
      if (epoch !== state.epoch) return;
      if (/still fetching|503/.test(error.message) && attempt < 45) {
        await new Promise(r => setTimeout(r, 1500));
      } else {
        view.replaceChildren(el("p", "empty", error.message));
        return;
      }
    }
  }
  if (epoch !== state.epoch) return;
  state.meta = payload.meta;
  function remainingStories() {
    const includeRead = local && (onlyBlindspots || params.get("q").trim());
    const stories = includeRead ? payload.stories : window.OpenbandLineup.unreadStories(payload.stories, payload.meta.generated);
    state.total = stories.length;
    updateChrome();
    return stories;
  }
  if (!onlyBlindspots && payload.stories.length) {
    const drawLineup = completed => {
      window.OpenbandLineup.mount(view, {
        distribution: local && distribution,
        blindspotPreview(highlights, stories) {
          const pick = stories.find(item => item.blindspot && !highlights.includes(item));
          if (!pick) return;
          const preview = el("section", "blindspot-preview");
          preview.append(el("h2", null, "Today’s blindspot"), blindspotCard(pick));
          return preview;
        },
        stories: remainingStories(),
        generated: payload.meta.generated,
        filtered: Boolean(params.get("q").trim()) || params.get("sort") !== "rank" || params.get("min_outlets") !== "2",
        getFollowupCatalog,
        getStory: id => Data.story(id),
        onOpenArticle: recordRead,
        onAdvance: drawLineup,
        canRemove: story => story.added_by && Added.all().some(s => s.id === story.id),
        onRemove: id => { Added.remove(id); show("stories"); },
      });
      if (completed) {
        const notice = el("div", "completion-note");
        const undo = el("button", "choice", "Undo");
        notice.append(el("span", null, completed.keys.length + (completed.keys.length === 1 ? " story" : " stories") + " marked read"), undo);
        undo.onclick = () => {
          completed.restore();
          drawLineup();
          view.querySelector(".lineup-title a")?.focus();
        };
        view.prepend(notice);
        undo.focus();
      }
    };
    drawLineup();
    return;
  }
  const stories = remainingStories();
  const pageSize = 7;
  const pages = Math.max(1, Math.ceil(stories.length / pageSize));
  state.page = Math.min(state.page, pages - 1);
  const draw = () => {
    view.replaceChildren();
    if (onlyBlindspots) {
      view.append(el("h1", "page-title", "Blindspots"), el("p", "section-note", "Stories with uneven coverage across the outlets in this edition."));
    }
    if (onlyBlindspots && payload.stories.length && !stories.length) {
      view.appendChild(el("p", "empty", "You’ve completed all the blindspot stories in this edition."));
      return;
    }
    if (!stories.length) {
      view.appendChild(el("p", "empty", onlyBlindspots ? "No stories meet the blindspot threshold in this edition." : "No stories match these filters."));
      return;
    }
    const start = state.page * pageSize;
    const slice = stories.slice(start, start + pageSize);
    slice.forEach(story => view.appendChild(blindspotCard(story)));
    if (pages > 1) {
      const pager = el("nav", "pager");
      pager.setAttribute("aria-label", "Story pages");
      const move = (label, delta) => {
        const button = el("button", "btn ghost", label);
        button.disabled = state.page + delta < 0 || state.page + delta >= pages;
        button.addEventListener("click", () => {
          state.page += delta;
          draw();
          $("#main").focus({preventScroll:true});
          window.scrollTo(0, 0);
        });
        return button;
      };
      pager.append(move("Previous", -1), el("span", null, (state.page + 1) + " of " + pages), move("Next", 1));
      view.appendChild(pager);
    }
  };
  draw();
}

function newsletterIssue(issue, publication) {
  if (local) {
    const entry = el("div", "desk-entry public-issue");
    entry.append(el("time", "desk-date", readerDate(issue.published)), sourceLink(issue.url, issue.title));
    return entry;
  }
  const entry = el("details", "desk-entry");
  entry.setAttribute("name", "newsletter-issue");
  const summary = el("summary");
  const date = readerDate(issue.published?.length === 10 ? issue.published + "T12:00:00" : issue.published);
  if (date) {
    const when = el("time", "desk-date", date);
    when.dateTime = issue.published;
    summary.append(when);
  }
  summary.append(el("span", "desk-title", issue.title));
  const copy = el("div", "desk-preview");
  entry.append(summary, copy);
  entry.addEventListener("toggle", () => {
    if (!entry.open || copy.hasChildNodes()) return;
    for (const paragraph of issue.paragraphs || []) copy.append(el("p", null, paragraph));
    const links = el("ul", "newsletter-links");
    for (const item of issue.links || []) {
      const link = sourceLink(item.url, item.label);
      if (!link) continue;
      const row = el("li");
      row.append(link);
      links.append(row);
    }
    if (links.childElementCount) copy.append(el("h3", null, "Links in this issue"), links);
    const original = sourceLink(issue.url, "Read at " + publication);
    if (original) copy.append(original);
  });
  return entry;
}

async function renderNewsletters(root) {
  const section = el("section", "desk newsletter");
  section.append(el("h1", "desk-heading", "Newsletter"));
  root.replaceChildren(section);
  let publications;
  try {
    publications = await Data.newsletters();
  } catch (error) {
    section.append(el("p", "empty", error.message));
    return;
  }
  if (!section.isConnected) return;
  if (!publications.length) section.append(el("p", "empty", "No newsletter issues in this edition."));
  for (const publication of publications) {
    const group = el("section", "newsletter-publication");
    const header = el("header");
    header.append(el("h2", null, publication.name), el("p", null, publication.topic));
    if (publication.status === "archive") header.append(el("small", null, "Archive pick · Feed unavailable"));
    if (publication.status === "cached") header.append(el("small", null, "Last available issues"));
    const issues = el("div");
    for (const issue of publication.issues) issues.append(newsletterIssue(issue, publication.name));
    group.append(header, issues);
    section.append(group);
  }
}

async function renderDesk() {
  const root = $("#view");
  root.replaceChildren(loading("Gathering articles…"));
  const rows = await Data.reads();
  if (state.view === "reads") {
    root.replaceChildren();
    window.OpenbandDesk.mount(root, {reads: rows});
  }
}

async function renderSources() {
  const view = $("#view");
  view.textContent = "";
  view.appendChild(loading("Loading sources…"));
  const epoch = state.epoch;
  const payload = await Data.sources();
  if (state.epoch !== epoch || state.view !== "sources") return;
  state.sources = payload;
  state.meta = payload.meta;
  updateChrome();
  view.textContent = "";

  if (local) {
    const {sourceDirectory} = await import("/source-directory.js");
    if (state.epoch !== epoch) return;
    sourceDirectory(view, payload, LABEL, el);
    if (document.activeElement === view) {
      const title = view.querySelector("h1");
      title.tabIndex = -1;
      title.focus({preventScroll:true});
    }
    return;
  }
  const meta = payload.meta;
  const stats = el("div", "stat-row");
  const addStat = (value, label) => {
    const box = el("div", "stat");
    box.appendChild(el("b", null, value));
    box.appendChild(el("span", null, label));
    stats.appendChild(box);
  };
  addStat(payload.sources.length, "outlets polled");
  addStat(payload.sources.reduce((n, s) => n + s.feeds, 0), "RSS feeds");
  addStat(meta.article_count, "articles in this batch");
  addStat(meta.story_count, "multi-source stories");
  view.appendChild(stats);

  for (const [slug, label] of BUCKETS) {
    const group = payload.sources.filter((s) => s.lean_slug === slug);
    if (!group.length) continue;
    const head = el("div", "section-head");
    head.appendChild(el("h3", null, label));
    head.appendChild(el("span", null, `${group.length} outlets · ` +
      `${group.reduce((n, s) => n + s.article_count, 0)} articles`));
    view.appendChild(head);

    const grid = el("div", "grid");
    for (const source of group.sort((a, b) => b.article_count - a.article_count)) {
      const card = el("div", "card " + slug);
      card.appendChild(el("span", "n", String(source.article_count)));
      card.appendChild(el("h4", null, source.name));
      card.appendChild(el("p", null,
        `${source.owner} · ${source.country} · ${source.factuality} factuality`));
      if (source.error) {
        card.appendChild(el("p", null, `⚠ ${source.feeds_ok}/${source.feeds} feeds responded`));
      }
      grid.appendChild(card);
    }
    view.appendChild(grid);
  }

  const head = el("div", "section-head");
  head.appendChild(el("h3", null, "Ownership concentration"));
  head.appendChild(el("span", null, "parent companies behind this batch"));
  view.appendChild(head);
  const table = el("table", "owners");
  const top = meta.top_owners[0]?.[1] || 1;
  for (const [name, count] of meta.top_owners) {
    const tr = el("tr");
    tr.appendChild(el("td", null, name));
    const cell = el("td");
    const meter = el("div", "meter");
    meter.style.width = (100 * count / top) + "%";
    cell.appendChild(meter);
    tr.appendChild(cell);
    tr.appendChild(el("td", null, count + " articles"));
    table.appendChild(tr);
  }
  view.appendChild(table);
}

async function renderBias() {
  const view = $("#view");
  view.textContent = "";
  const data = reads();

  // The comparison bar needs batch meta; on a direct #bias load it may not
  // have arrived yet, so wait for it rather than silently dropping the bar.
  if (!state.meta) {
    try {
      state.meta = await Data.meta();
      updateChrome();
    } catch (_) { /* comparison bar is optional */ }
  }

  if (state.view !== "bias") return;
  if (!data.total) {
    const box = el("div", "prose");
    box.appendChild(el("h3", null, "My Bias"));
    box.appendChild(el("p", null,
      "Nothing tracked yet. Every time you open an article from a coverage comparison, the lean of " +
      "the outlet you clicked is tallied here — locally, in this browser only. Read a few " +
      "stories and come back to see the shape of your own diet."));
    view.appendChild(box);
    return;
  }

  const bar = {};
  for (const [slug] of BUCKETS) bar[slug] = data.leans[slug] || 0;

  const box = el("div", "prose");
  box.appendChild(el("h3", null, `Your reading — ${data.total} articles opened`));
  box.appendChild(biasBar(bar, data.total));
  box.appendChild(biasLegend(bar, data.total));

  if (state.meta) {
    box.appendChild(el("h3", null, "What was on offer"));
    box.appendChild(el("p", null,
      "For comparison, this is the lean distribution of every article Openband gathered " +
      "in the current batch. A gap between the two bars is the interesting part."));
    const total = Object.values(state.meta.bar).reduce((a, b) => a + b, 0);
    box.appendChild(biasBar(state.meta.bar, total));
    box.appendChild(biasLegend(state.meta.bar, total));
  }

  // Only the five political buckets carry a position. "Unrated" sits last in
  // BUCKETS, so weighting by index would have scored it +3 — further right than
  // Right — and quietly skewed the verdict.
  const WEIGHTS = { left: -2, lean_left: -1, center: 0, lean_right: 1, right: 2 };
  const scored = Object.keys(WEIGHTS).reduce((n, slug) => n + (bar[slug] || 0), 0);
  const leanScore = scored
    ? Object.entries(WEIGHTS).reduce((sum, [slug, w]) => sum + (bar[slug] || 0) * w, 0) / scored
    : 0;
  const verdict = Math.abs(leanScore) < 0.35 ? "fairly balanced"
    : leanScore < 0 ? "tilted left" : "tilted right";
  box.appendChild(el("h3", null, "Read on the whole"));
  box.appendChild(el("p", null,
    `Your average article sits at ${leanScore.toFixed(2)} on a −2 (left) to +2 (right) ` +
    `scale — ${verdict}.` +
    (bar.unrated ? ` ${bar.unrated} article${bar.unrated === 1 ? "" : "s"} came from ` +
      "outlets with no rating and are left out of that figure." : "")));

  box.appendChild(el("h3", null, "Outlets you open most"));
  const table = el("table", "owners");
  const ranked = Object.entries(data.outlets).sort((a, b) => b[1] - a[1]).slice(0, 12);
  for (const [name, count] of ranked) {
    const tr = el("tr");
    tr.appendChild(el("td", null, name));
    const cell = el("td");
    const meter = el("div", "meter");
    meter.style.width = (100 * count / ranked[0][1]) + "%";
    cell.appendChild(meter);
    tr.appendChild(cell);
    tr.appendChild(el("td", null, String(count)));
    table.appendChild(tr);
  }
  box.appendChild(table);

  const reset = el("button", "btn ghost", "Reset my history");
  reset.style.marginTop = "18px";
  reset.addEventListener("click", () => { localStorage.removeItem(READS_KEY); renderBias(); });
  box.appendChild(reset);
  view.appendChild(box);
}

function renderAbout() {
  const view = $("#view");
  view.innerHTML = `
<div class="prose">
  <h1 class="page-title">Method</h1>
  <h3>Where the stories come from</h3>
  <p>Openband groups articles from public news feeds using Groundish News. Shared, distinctive words in a headline and its excerpt help identify coverage of the same event. Open a comparison to check the original headlines.</p>
  <h3>What the ratings describe</h3>
  <p>The colored bar counts each publisher once. Its labels describe an outlet's overall output. Groundish's registry uses hand-entered estimates informed by AllSides, Ad Fontes Media and Media Bias/Fact Check. Outlets without a rating are marked separately.</p>
  <h3>How a blindspot is flagged</h3>
  <p>Openband compares the share of responding publishers on each side that carried a story. It flags an event when at least five outlets covered it, coverage on one side reached at most 7%, and coverage on the other reached at least 12% across three outlets and was at least 2.5 times as high. The sections sampled, outages and different headline wording can all affect the result.</p>
  <h3>Summaries and original articles</h3>
  <p id="article-method">The default summaries select sentences from publisher excerpts. Optional AI summaries are labeled with their model. Deep reads includes individual articles from the Post, the Journal and Semafor. Openband checks publisher pages and archived copies when building the edition. Available article text opens here.</p>
  <p><a href="https://github.com/Just-Rice/groundish-news">Groundish News by Just-Rice</a> · MIT License</p>
</div>`;
  if (local) $("#article-method").textContent = "Openband compares headlines and links to original reporting. Some publishers require subscriptions. My edition lists everything that passes your filters. You choose the order. Opening or saving a story never teaches an interest.";
}

function setupAddPanel() {
  const panel = $("#addpanel");
  const input = $("#addinput");
  const status = $("#addstate");
  const result = $("#addresult");

  $("#addbtn").addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) input.focus();
  });
  document.addEventListener("click", (event) => {
    if (!panel.hidden && !panel.contains(event.target) && event.target !== $("#addbtn")) {
      panel.hidden = true;
    }
  });

  const run = async () => {
    const query = input.value.trim();
    if (query.length < 3) { status.textContent = "Type a few more characters"; return; }
    $("#addgo").disabled = true;
    status.textContent = "Searching world coverage…";
    result.textContent = "";
    try {
      const articles = toArticles(
        await searchNews(query, (text) => { status.textContent = text; }), query);
      if (!articles.length) {
        status.textContent = "No coverage found in the last 7 days";
        return;
      }
      const story = buildStory(articles, query);
      Added.add(story);
      status.textContent = "";
      result.textContent = "";
      const rated = story.rated_count;
      result.appendChild(el("div", "hit",
        `Added — ${story.outlet_count} outlets` +
        (rated ? `, ${rated} with a bias rating.` :
                 `, none of them in the ratings registry, so this story has no bias bar.`)));
      for (const article of story.articles.slice(0, 8)) {
        const hit = el("div", "hit");
        hit.appendChild(el("b", null, article.source));
        hit.appendChild(document.createTextNode(" — " + article.title.slice(0, 70)));
        result.appendChild(hit);
      }
      show(state.view);
    } catch (err) {
      status.textContent = "";
      result.textContent = "";
      result.appendChild(el("div", "hit", err.message));
    } finally {
      $("#addgo").disabled = false;
    }
  };
  $("#addgo").addEventListener("click", run);
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") run(); });
}

function setupKeyPanel() {
  const panel = $("#keypanel");
  const input = $("#keyinput");
  const state_ = $("#keystate");
  const paint = () => {
    const key = Keys.get();
    state_.textContent = key ? "Key saved in this browser" : "No key set";
    $("#keybtn").textContent = key ? "Gemini key ✓" : "Gemini key";
  };
  paint();

  $("#keybtn").addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      input.value = Keys.get();
      input.focus();
    }
  });
  $("#keysave").addEventListener("click", () => {
    Keys.set(input.value.trim());
    paint();
    panel.hidden = true;
    if (readingRoute(location.hash)) route();
  });
  $("#keyclear").addEventListener("click", () => {
    Keys.set("");
    input.value = "";
    paint();
    panel.hidden = true;
    if (readingRoute(location.hash)) route();
  });
  document.addEventListener("click", (event) => {
    if (!panel.hidden && !panel.contains(event.target) && event.target !== $("#keybtn")) {
      panel.hidden = true;
    }
  });
}

/* ------------------------------------------------------------- app chrome */
function updateChrome() {
  const meta = state.meta;
  if (!meta) return;
  $("#result-count").textContent = state.total + " matching stories";
  $("#freshness").textContent = "Updated " + ago(meta.generated);
  const date = new Date(meta.generated);
  if (!Number.isNaN(date.getTime())) {
    $("#edition-date").dateTime = meta.generated;
    $("#edition-date").textContent = date.toLocaleDateString("en-US", {weekday: "long", month: "long", day: "numeric", year: "numeric"});
  }
}

// Only news-backed routes wait for the shared edition. A late response must
// never interrupt local settings, a saved snapshot or the separate video feed.
const newsViews = new Set(["stories", "blindspots", "reads", "newsletter", "sources", "for-you"]);
let loadingNews = false;
function newsStatus(root) {
  if (loadingNews) {
    root.replaceChildren(loading("Opening the edition…"));
    return;
  }
  const message = el("div", "empty", "The news edition is unavailable. ");
  message.setAttribute("role", "status");
  const retry = el("button", "choice", "Retry");
  retry.onclick = loadNews;
  message.append(retry);
  root.replaceChildren(message);
}

async function loadNews() {
  if (loadingNews) return;
  loadingNews = true;
  const refresh = $("#refresh");
  refresh.disabled = true;
  refresh.textContent = "Loading edition…";
  if (!Data.bundle && newsViews.has(state.view)) newsStatus($("#view"));
  const previous = Data.bundle;
  try {
    await Data.loadEdition();
    state.meta = Data.bundle.meta;
    followupCatalog = null;
    updateChrome();
    window.OpenbandSaves.setEdition(Data.bundle);
  } catch {
    $("#freshness").textContent = previous ? "Couldn’t update. Showing the last loaded edition." : "News unavailable";
    if (previous) $(".tools").open = true;
  } finally {
    loadingNews = false;
    refresh.disabled = false;
    refresh.textContent = "Reload edition";
  }
  if (Data.bundle && previous !== Data.bundle && state.view === "personalization") local.updatePreview(Data.bundle);
  if (newsViews.has(state.view) && (!previous || previous !== Data.bundle)) {
    if (!state.rendered && readingRoute(location.hash)) route();
    else if (readingRoute(location.hash)) state.rendered = null;
    else show(state.view);
  }
}

function activeFilters(view) {
  const row = $("#active-filters");
  row.replaceChildren();
  row.hidden = true;
  if (view !== "stories") return;
  const filters = [[$("#q"), "", "Search"], [$("#sort"), "rank", "Sort"], [$("#min_outlets"), "2", "Minimum outlets"]];
  const active = filters.filter(([input, initial]) => input.value.trim() !== initial);
  if (!active.length) return;
  function remove(items) {
    for (const [input, initial] of items) input.value = initial;
    show("stories");
    (row.querySelector("button") || $("#filter-trigger")).focus({preventScroll:true});
  }
  for (const item of active) {
    const [input, , label] = item;
    const value = input.selectedOptions?.[0]?.textContent || input.value.trim();
    const chip = el("button", "filter-chip", label + " · " + value + " ×");
    chip.setAttribute("aria-label", "Remove " + label + " " + value);
    chip.onclick = () => remove([item]);
    row.append(chip);
  }
  const clear = el("button", "clear-filters", "Clear all");
  clear.onclick = () => remove(active);
  row.append(clear);
  row.hidden = false;
}

function show(view) {
  const known = ["stories", "blindspots", "reads", "watch", "newsletter", "saved", "sources", "bias", "about"];
  if (local) {
    known.push("for-you", "personalization");
    if (view === "bias") view = "personalization";
  }
  if (!known.includes(view)) view = "stories";
  if (state.view !== view) state.page = 0;
  if (["stories", "blindspots", "reads", "saved", "for-you"].includes(view)) state.readView = view;
  state.view = state.rendered = view;
  state.epoch++;
  const read = view !== "watch" && view !== "newsletter";
  document.body.dataset.view = view;
  $("#read-tab").setAttribute("aria-current", read ? "page" : "false");
  for (const tab of document.querySelectorAll(".destinations [data-view]")) {
    tab.setAttribute("aria-current", tab.dataset.view === view ? "page" : "false");
  }
  document.querySelectorAll(".subnav a").forEach(tab => tab.setAttribute("aria-current", tab.dataset.view === view ? "page" : "false"));
  $("#read-tools").hidden = !read;
  $("#filter-trigger").hidden = view !== "stories";
  $("#filters").hidden = view !== "stories" || $("#filter-trigger").getAttribute("aria-expanded") !== "true";
  $("#result-count").textContent = "";
  if (local) activeFilters(view);
  if (!$("#main").hidden) window.scrollTo(0, 0);
  const root = $("#view");
  if (local && !Data.bundle && newsViews.has(view)) return newsStatus(root);
  if (view === "stories" || view === "blindspots") renderStories(view === "blindspots");
  else if (view === "personalization") local.settings(root, Data.bundle);
  else if (view === "for-you") local.myEdition(root, Data.bundle);
  else if (view === "newsletter") {
    renderNewsletters(root);
  } else if (view === "watch") {
    const container = el("div");
    root.replaceChildren(container);
    window.OpenbandWatch.mount(container, {
      hosted: Data.mode === "hosted",
      static: Boolean(local) || Data.mode === "snapshot" || Data.mode === "static",
      edition: Data.bundle?.meta.generated,
    });
  } else if (view === "reads") renderDesk().catch(e => { if (state.view === "reads") root.replaceChildren(el("p", "empty", e.message)); });
  else if (view === "saved") {
    const container = el("div");
    root.replaceChildren(container);
    window.OpenbandSaves.mount(container);
  }
  else if (view === "sources") {
    const epoch = state.epoch;
    renderSources().catch(() => {
      if (state.epoch !== epoch) return;
      const retry = el("button", "choice", "Reload sources");
      retry.onclick = () => location.reload();
      root.replaceChildren(el("p", "empty", "Couldn’t open the source directory."), retry);
    });
  }
  else if (view === "bias") renderBias();
  else renderAbout();
}

async function pollRefresh() {
  $("#refresh").disabled = true;
  $("#freshness").classList.add("busy");
  $("#freshness").textContent = "Fetching feeds…";
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const status = await (await fetch("api/status")).json();
    if (!status.refreshing) {
      state.meta = status.meta;
      break;
    }
  }
  $("#refresh").disabled = false;
  $("#freshness").classList.remove("busy");
  refreshEditionView();
}

function refreshEditionView() {
  show(state.view);
  if (readingRoute(location.hash)) route();
}

/* Views and open stories live in the URL hash, so any of them can be linked. */
function navigate(view) {
  if (location.hash.replace(/^#/, "") === view) show(view);
  else location.hash = view;
}

const readingSections = new Set(["#story", "#compare", "#read"]);
if (local) readingSections.add("#snapshot");

function readingRoute(fragment) {
  if (typeof fragment !== "string" || !fragment.startsWith("#")) return null;
  if (fragment.includes("?") || fragment.includes("#", 1)) return null;
  const [section, id, article, extra] = fragment.split("/", 4);
  if (!readingSections.has(section) || !id || article === "" || extra !== undefined) return null;
  try {
    return {kind: section.slice(1), id: decodeURIComponent(id), article: article && decodeURIComponent(article)};
  } catch { return null; }
}

const editionTitle = document.title;
const destinations = {"for-you": "My edition", stories: "lineup", blindspots: "blindspots", reads: "deep reads", saved: "saved", watch: "watch", newsletter: "newsletter"};
const sessionPrefix = Date.now().toString(36);
let entryNumber = 0;
let visit;
let nextReader;
const positions = new Map();
const portableHistory = new Map();

function storeVisit(entry) {
  // Changing only the state preserves portable file:// URLs and their hash history.
  try { history.replaceState({...history.state, openbandVisit: entry}, ""); }
  catch { portableHistory.set(location.href, entry); }
}

function enterVisit() {
  const url = location.href;
  const opener = nextReader?.url === url ? nextReader : null;
  nextReader = null;
  // Back and Forward restore the state attached to that specific history entry,
  // even when several visits share a URL. Older entries already have a key.
  let entry = history.state?.openbandVisit || portableHistory.get(url);
  if (opener || !entry) {
    entry = {key: sessionPrefix + "-" + (++entryNumber)};
    if (opener) {
      entry.parent = opener.parent;
      entry.section = opener.section;
    }
    storeVisit(entry);
  }
  const place = positions.get(entry.key) || entry.place || {y: 0};
  positions.set(entry.key, place);
  visit = {entry, place, url};
}

function rememberOpener(link) {
  const place = visit.place;
  place.y = window.scrollY;
  place.href = link.getAttribute("href");
  place.label = link.getAttribute("aria-label") || link.textContent;
  storeVisit({...visit.entry, place});
}

function restorePlace(root, fallback) {
  const {y, href, label} = visit.place;
  const match = () => {
    if (!href) return null;
    const links = Array.from(root.querySelectorAll("a[href]")).filter(link => link.getAttribute("href") === href);
    return links.find(link => (link.getAttribute("aria-label") || link.textContent) === label) || links[0];
  };
  const focus = target => {
    // Comparison links may live in an outlet disclosure that was open on the previous visit.
    for (let details = target.closest("details"); details; details = details.parentElement?.closest("details")) details.open = true;
    target.focus({preventScroll: true});
    window.scrollTo(0, y);
  };
  const link = match();
  focus(link || fallback);
  if (href && !link) {
    // Related articles and the Saved shelf can finish painting after the headline.
    const restoring = visit;
    requestAnimationFrame(() => {
      if (visit !== restoring || !root.isConnected || root.hidden || document.activeElement !== fallback) return;
      const later = match();
      if (later) focus(later);
    });
  }
}

function readerReady(heading) {
  const page = $("#story-page");
  page.removeAttribute("aria-busy");
  document.title = heading.textContent + " | Openband";
  restorePlace(page, heading);
}

function backFromReader() {
  if (visit.entry.parent) {
    history.back();
    return;
  }
  // A shared URL has no in-app predecessor. Its back button opens its edition section.
  location.replace("#" + state.view);
}

function route() {
  const page = $("#story-page");
  const main = $("#main");
  const wasReading = !page.hidden;
  const reading = readingRoute(location.hash);
  enterVisit();
  if (reading) {
    const snapshot = reading.kind === "snapshot";
    const section = visit.entry.section || (snapshot ? "saved" : reading.kind === "read" ? "reads" : "stories");
    if (state.rendered !== section) show(section);
    if (local && !snapshot && !Data.bundle && !local.get("save:" + reading.id)) {
      readerRevision++;
      main.hidden = false;
      page.hidden = true;
      state.rendered = null;
      newsStatus($("#view"));
      return;
    }
    main.hidden = true;
    page.hidden = false;
    page.setAttribute("aria-busy", "true");
    $(".skip-link").setAttribute("href", "#story-page");
    const parent = readingRoute(visit.entry.parent);
    const label = parent ? {story: "story", read: "article", compare: "comparison", snapshot: "saved copy"}[parent.kind] : destinations[section] || "lineup";
    ($("#reader-back [data-reader-back-label]") || $("#reader-back")).textContent = "Back to " + label;
    $("#reader-tools").replaceChildren();
    $("#reader-content").replaceChildren(loading("Opening story…"));
    window.scrollTo(0, 0);
    const pending = reading.kind === "read" ? openDeepRead(reading.id) : openStory(reading.id, reading.kind === "compare", reading.article, snapshot);
    const revision = readerRevision;
    pending.catch(() => {
      if (revision === readerRevision) showReadingError("The reader couldn’t load this story.", true);
    });
    return;
  }

  readerRevision++;
  page.hidden = true;
  main.hidden = false;
  page.removeAttribute("aria-busy");
  $(".skip-link").setAttribute("href", "#main");
  document.title = editionTitle;
  const view = location.hash.slice(1) || "stories";
  if (view !== state.rendered) show(view);
  if (wasReading && local && state.view === "for-you") local.refreshEdition();
  if (wasReading) {
    const fallback = state.view === "saved" && $("#view h1") || main;
    restorePlace(main, fallback);
  }
}

async function init() {
  $(".skip-link").addEventListener("click", event => {
    event.preventDefault();
    const target = $("#story-page").hidden ? $("#main") : ($("#reader-title") || $("#reader-back"));
    target.focus();
  });
  if (local) {
    $(".wordmark img").src = "/mark.svg";
    document.querySelector('meta[name="theme-color"]').content = "#142d23";
    for (const item of document.querySelectorAll("[data-public-only]")) item.hidden = false;
    $("#storage-note").hidden = local.sample || local.persistent();
    $("#refresh").textContent = "Reload edition";
    $("#addbtn").hidden = true;
    $('a[href="#bias"]').hidden = true;
  } else if (document.documentElement.hasAttribute("data-hosted")) {
    for (const item of document.querySelectorAll("[data-account]")) item.hidden = false;
    $("#signout").addEventListener("click", async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await fetch("/api/auth/sign-out", {
          method: "POST", mode: "same-origin", redirect: "error",
          headers: { "Content-Type": "application/json" }, body: "{}",
        });
        if (!result.ok && result.status !== 401) throw new Error("Sign-out failed");
        window.dispatchEvent(new Event("openband:signed-out"));
        location.search = "?signin=1";
      } catch {
        button.textContent = "Retry sign out";
        $(".tools").open = true;
        button.disabled = false;
      }
    });
  }
  if (local) {
    Data.mode = "public";
    // Respect explicit links. Readers who have set exclusions start behind
    // those filters on their next visit, with the common Lineup still one click away.
    if (!location.hash && local.enabled() &&
        (local.get("filters")?.length || local.get("hideOpened") || local.profile().hidden.length)) {
      history.replaceState(history.state, "", "#for-you");
    }
    window.addEventListener("openband:filters-changed", () => {
      if (state.view === "for-you") local.refreshEdition();
      if (state.view === "watch") show("watch");
    });
  } else {
    try {
      await Data.init();
    } catch (err) {
      const message = el("div", "empty", err.message + " ");
      const retry = el("button", "btn ghost", "Retry");
      retry.addEventListener("click", () => location.reload());
      message.append(retry);
      $("#view").replaceChildren(message);
      return;
    }
  }
  window.OpenbandSaves.init(Data.mode);
  if (Data.mode === "static" || Data.mode === "hosted") {
    $("#refresh").textContent = "Reload edition";
    $("#keybtn").hidden = false;
  }
  if (Data.mode === "snapshot") $("#refresh").hidden = true;
  $("#read-tab").addEventListener("click", () => navigate(state.readView));
  $("#filter-trigger").addEventListener("click", event => {
    const open = $("#filters").hidden;
    $("#filters").hidden = !open;
    event.currentTarget.setAttribute("aria-expanded", String(open));
    if (open) $("#q").focus();
  });
  document.addEventListener("click", event => {
    const tools = $(".tools");
    const menuLink = event.target.closest(".tool-menu a");
    if (local && menuLink && !event.defaultPrevented && event.button === 0 &&
        !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      const destination = menuLink.getAttribute("href").slice(1);
      const focusView = () => requestAnimationFrame(() => {
        if (state.rendered !== destination || !$("#story-page").hidden) return;
        const target = $("#view h1") || $("#view");
        target.tabIndex = -1;
        target.focus({preventScroll: true});
      });
      if (state.rendered === destination && $("#story-page").hidden) focusView();
      else window.addEventListener("hashchange", focusView, {once: true});
    }
    if (!tools.contains(event.target) || event.target.closest(".tool-menu a, .tool-menu button")) tools.open = false;
    const link = event.target.closest("a");
    if (!link || !readingRoute(link.getAttribute("href")) || event.defaultPrevented ||
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target === "_blank") return;
    if (link.href === location.href) return;
    rememberOpener(link);
    nextReader = {url: link.href, parent: location.hash || "#stories", section: state.view};
    // The browser creates a real history entry for every story, outlet, and related read.
  });
  if (!local) {
    setupKeyPanel();
    setupAddPanel();
  }

  $("#tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("button[data-view]");
    if (tab) navigate(tab.dataset.view);
  });
  document.querySelectorAll(".inline-tab").forEach((link) => {
    link.addEventListener("click", (event) => { event.preventDefault(); navigate(link.dataset.view); });
  });
  window.addEventListener("hashchange", route);
  window.addEventListener("openband:creators-changed", () => { followupCatalog = null; });
  $("#refresh").addEventListener("click", async () => {
    if (local) return loadNews();
    if (Data.mode === "static" || Data.mode === "hosted") {
      const button = $("#refresh");
      button.disabled = true;
      button.textContent = "Reloading";
      try {
        await Data.loadEdition();
        followupCatalog = null;
        state.meta = Data.bundle.meta;
        updateChrome();
        refreshEditionView();
      } catch {
        $("#freshness").textContent = "Couldn’t update. Showing the last loaded edition.";
        $(".tools").open = true;
      }
      button.disabled = false;
      button.textContent = "Reload edition";
      return;
    }
    await fetch("api/refresh", { method: "POST" });
    pollRefresh();
  });
  $("#reader-back").addEventListener("click", backFromReader);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || $("#story-page").hidden || document.querySelector("dialog[open]")) return;
    if ($(".tools").open || !$("#keypanel").hidden || !$("#addpanel").hidden) return;
    event.preventDefault();
    backFromReader();
  });
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.addEventListener("scroll", () => {
    if (visit?.url === location.href && !$("#story-page").hasAttribute("aria-busy")) visit.place.y = window.scrollY;
  }, {passive: true});

  let timer;
  const rerun = () => {
    clearTimeout(timer);
    state.page = 0;
    if (local) activeFilters(state.view);
    timer = setTimeout(() => { if (state.view === "stories") show("stories"); }, 180);
  };
  $("#q").addEventListener("input", rerun);
  $("#sort").addEventListener("change", rerun);
  $("#min_outlets").addEventListener("change", rerun);

  // Header chrome (freshness, blindspot count) should be right on any entry view.
  if (local) loadNews();
  else Data.meta().then((meta) => {
    state.meta = meta;
    updateChrome();
  }).catch(() => {});

  route();
}
init();
