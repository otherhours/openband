// Editorial treatments use the words and source credits already present in this edition.
window.OpenbandEditorial = (() => {
  "use strict";

  const sentences = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "sentence" }) : null;
  const stop = new Set(("about after again all also amid among and another any are around because been before being between both but can could did does during " +
    "each first for from had has have her here him his how inside into its just latest more most new news next not now off only other our out over people report reports said " +
    "says saying she should some state states still such than that the their them then there these they this those through under " +
    "united very was were what when where which while who why will with would year years you your announces announced week today").split(/\s+/));
  const shortUpdate = /\b(?:announces?|announced|approves?|approved|begins?|closes?|closed|cuts?|debut\w*|earns?|ends?|finishes?|gains?|hires?|hits?|launch\w*|opens?|passes|raises?|reached|releases?|resigns?|returns?|signs?|sold|splits?|unveils?|voted|wins?|won)\b/i;
  const teaser = /(?:…|\.{3}|\b(?:read more|find out|here.s (?:what|how|why)|what (?:you need to know|happens next)|click here|full story|learn more|this article|continue reading|sign up|subscribe|listen to|find the answer|we (?:explain|explore))\b)/i;

  function brief(article) {
    const copy = (article?.summary || "").replace(/\s+/g, " ").trim();
    const title = article?.title?.trim() || "";
    if (!title || !article.source || copy.length < 65 || copy.length > 380 || /[?？]/.test(title + copy) || teaser.test(copy)) return null;
    if (!shortUpdate.test(title) && !/[$€£%]|\d+(?:[-:]\d+)+|\d+\s*(?:million|billion|percent|points|goals)\b/i.test(title)) return null;
    if (!/[.!][”’"')]?$/.test(copy)) return null;
    const parts = sentences
      ? Array.from(sentences.segment(copy), part => part.segment.trim())
      : copy.split(/(?<=[.!])\s+(?=[A-Z“"])/u);
    if (parts.length !== 2 || parts.some(part => part.length < 18)) return null;
    return copy;
  }

  function words(text) {
    const tokens = String(text || "").normalize("NFKC").toLowerCase().replace(/[’']s\b/g, "").match(/[\p{L}\d]+/gu) || [];
    return new Set(tokens.filter(token => token.length > 2 && !stop.has(token)));
  }

  function intersection(left, right) {
    return [...left].filter(term => right.has(term));
  }

  function normalizedUrl(value) {
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) ? url.origin + url.pathname.replace(/\/$/, "") + url.search : "";
    } catch (_) { return ""; }
  }

  function bestFollowup(story, { reads = [], watch = null } = {}) {
    const main = words(story.title);
    // A shared multiword name (a studio, government or game) identifies a
    // subject, not an event. Count its words together when checking evidence.
    const namePhrases = (story.title.match(/\p{Lu}[\p{L}’']*(?:[ -]\p{Lu}[\p{L}’']*)+/gu) || [])
      .map(words).filter(phrase => phrase.size >= 2);
    function anchors(shared) {
      return shared.length - namePhrases.reduce((discount, phrase) =>
        discount + Math.max(0, shared.filter(word => phrase.has(word)).length - 1), 0);
    }
    const members = story.articles || [];
    const leadUrls = new Set(members.filter(item => item.title === story.title).map(item => normalizedUrl(item.url)).filter(Boolean));
    const memberUrls = new Set(members.map(item => normalizedUrl(item.url)).filter(Boolean));
    const titles = new Set([story.title, ...members.map(item => item.title), ...(story.headlines || []).map(item => item.title)]);
    const variants = [...titles].filter(Boolean).map(words);
    const storyDate = Date.parse(story.last_published || story.first_published);
    const names = new Map((watch?.channels || []).map(channel => [channel.id, channel.name]));
    const candidates = [
      ...reads.filter(item => item.id && normalizedUrl(item.url) && !leadUrls.has(normalizedUrl(item.url))).map(item => ({ kind: "read", item, credit: item.source })),
      ...(watch?.videos || []).filter(item => /^[\w-]{11}$/.test(item.id) && names.has(item.channel_id))
        .map(item => ({ kind: "watch", item, credit: names.get(item.channel_id) })),
    ];
    let best = null;
    let bestScore = 0;
    for (const candidate of candidates) {
      const item = candidate.item;
      if (Math.abs(storyDate - Date.parse(item.published)) > 7 * 86400_000) continue;
      const title = words(item.title);
      const mainOverlap = intersection(main, title).length;
      // Syndicated copies with an equivalent headline offer no additional angle.
      if (!title.size || mainOverlap / Math.max(main.size, title.size) >= 0.84) continue;
      const detail = words(item.title + " " + (item.excerpt || ""));
      const member = candidate.kind === "read" && memberUrls.has(normalizedUrl(item.url));
      let score = member ? 1 : 0; // The edition grouper already linked this reporting.
      for (const variant of variants) {
        const common = intersection(variant, title);
        const supporting = intersection(variant, detail);
        const coverage = common.length / Math.sqrt(variant.size * title.size);
        // Two common subject words alone are weak evidence. Require agreement on
        // event details in the headline, or corroboration in a publisher's excerpt.
        if (common.filter(term => /\p{L}/u.test(term)).length < 2 || coverage < 0.28) continue;
        if (anchors(common) < 3 && anchors(supporting) < 4) continue;
        score = Math.max(score, coverage + Math.min(0.24, 0.06 * (supporting.length - common.length)));
      }
      if (!score) continue;
      // Prefer an additional angle whose excerpt also corroborates the lead;
      // a passing match to a peripheral member should carry less weight.
      const supported = intersection(main, detail).length;
      score += 0.12 * supported / Math.max(1, main.size);
      if (score >= 0.48 && score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    return best;
  }

  const requests = new WeakMap();
  async function renderFollowup(root, story, catalog) {
    const request = {};
    requests.set(root, request);
    root.hidden = true;
    root.replaceChildren();
    let items;
    try { items = await catalog; } catch (_) { return; }
    if (!items || requests.get(root) !== request) return;
    const followup = bestFollowup(story, items);
    if (!followup) return;
    const { item, kind, credit } = followup;
    const link = document.createElement("a");
    link.className = "edition-followup";
    const label = document.createElement("span");
    label.className = "edition-followup-credit";
    const duration = kind === "watch" && window.OpenbandWatch.duration(item.duration_seconds);
    label.textContent = [kind === "read" ? "Deep read" : "Watch", credit, duration].filter(Boolean).join(" · ");
    const headline = document.createElement("strong");
    headline.textContent = item.title;
    link.append(label, headline);
    if (kind === "read") {
      if (window.OpenbandLocal) {
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.addEventListener("click", () => window.OpenbandLocal.opened(item));
      } else link.href = "#read/" + encodeURIComponent(item.id);
    } else {
      link.href = "https://www.youtube.com/watch?v=" + item.id;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.addEventListener("click", event => {
        window.OpenbandWatch.showVideo(event, item);
        const local = window.OpenbandLocal;
        if (local) local.opened(local.videoItem(item, credit));
      });
    }
    root.replaceChildren(link);
    root.hidden = false;
  }

  return { brief, bestFollowup, renderFollowup };
})();
