// Pure ranking shared by the live database and the historical sample paper.
const DAY_MS = 86400000;
const stopWords = new Set(
  "about after again amid among could from have into latest more near over says than that their them these they this through under what when where which will with would"
    .split(" "),
);
const key = (value) => String(value ?? "").trim().toLowerCase();
const domainOf = (article) => key(article.domain || article.publisher);
const terms = (title) =>
  new Set((key(title).match(/[\p{L}\p{N}]{3,}/gu) || []).filter((word) => !stopWords.has(word)));
const ageDays = (value, now) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, (now - time) / DAY_MS) : 0;
};

function overlap(left, right) {
  let count = 0;
  for (const term of left) if (right.has(term)) count++;
  return count / Math.max(1, left.size + right.size - count);
}

function add(map, label, weight) {
  if (label) map.set(label, (map.get(label) || 0) + weight);
}

/**
 * @template T
 * @param {T[]} candidates
 * @param {Array<{id: number|string, title?: string, topic?: string, domain?: string, publisher?: string, rating?: number, rated?: boolean, saved?: boolean, affinityOnly?: boolean, position?: number, compared?: boolean, updated_at?: string|Date}>} signals
 * @param {{topics?: string[], fewerDeals?: boolean, now?: number, limit?: number, edition?: boolean}} options
 * @returns {Array<T & {reason: string}>}
 */
export function rankPicks(
  candidates,
  signals,
  { topics = [], fewerDeals = false, now = Date.now(), limit = 3, edition = false } = {},
) {
  const familiar = new Set(signals.filter(s => s.rating > 0 || s.saved || s.position >= 0.7).map(domainOf));
  const publicFeedback = signals.some(s => s.affinityOnly);
  const interests = new Set(topics.map(key));
  const seen = new Set();
  const sources = new Map();
  const subjects = new Map();
  const words = new Map();
  const consumedTitles = new Set();
  const titles = new Set();
  const daily = new Set();
  for (const signal of signals) {
    if (!signal.rated && !signal.rating && !signal.saved && !(signal.position > 0)) continue;
    if (!signal.affinityOnly) {
      seen.add(String(signal.id));
      if (signal.title) consumedTitles.add(key(signal.title));
    }
    if (signal.rated && signal.rating === 0) continue;
    // An explicit dislike takes priority over a save or a long read.
    const action = signal.rating < 0 ? -3 : Math.min(
      4,
      (signal.rating > 0 ? 3 : 0) + (signal.saved ? 1.5 : 0) +
        (signal.compared ? 1.1 : signal.position >= 0.7 ? 0.65 : 0),
    );
    const weight = action * 0.5 ** (ageDays(signal.updated_at, now) / 30);
    add(sources, domainOf(signal), weight);
    add(subjects, key(signal.topic), weight);
    for (const word of terms(signal.title)) add(words, word, weight);
  }

  const pool = [];
  for (const article of candidates) {
    const id = String(article.id);
    const title = key(article.title);
    if (seen.has(id) || daily.has(id) || (title && (titles.has(title) || consumedTitles.has(title)))) {
      continue;
    }
    daily.add(id);
    if (title) titles.add(title);
    const domain = domainOf(article);
    const topic = key(article.topic);
    const tokens = terms(article.title);
    let termWeight = 0;
    for (const token of tokens) termWeight += Math.tanh((words.get(token) || 0) / 3);
    // Shrink sparse feedback; a single click cannot monopolize the ranking.
    const factors = [
      [article.following ? 1.65 : 0, "You follow " + (article.follow_name || article.publisher)],
      [interests.has(topic) ? 1.25 : 0, "You follow " + article.topic],
      [1.9 * Math.tanh((subjects.get(topic) || 0) / 5), "Based on your interest in " + article.topic],
      [1.45 * Math.tanh((sources.get(domain) || 0) / 5), (publicFeedback ? "Based on your feedback for " : "Based on your reading from ") + article.publisher],
      [
        2.2 * Math.tanh(termWeight / Math.sqrt(Math.max(1, tokens.size))),
        publicFeedback ? "Related to your feedback and saves" : "Related to headlines you liked, saved, or read",
      ],
    ];
    const strongest = factors.reduce((best, factor) => factor[0] > best[0] ? factor : best);
    const freshness = 1.1 * 0.5 ** (ageDays(article.published, now) / 2);
    const score = factors.reduce((total, factor) => total + factor[0], freshness + (article.importance || 0));
    const deal = /\b(?:deals?|on sale|lowest price|\d+% off)\b/i.test(title);
    pool.push({
      article,
      domain,
      topic,
      tokens,
      deal,
      score: score - (fewerDeals && deal ? 6 : 0),
      reason: strongest[0] > 0.15 ? strongest[1] : "Discovery from " + article.publisher,
    });
  }

  // Greedy diversity reranking compares each candidate with the actual slate.
  const picked = [];
  const events = new Set();
  const discovered = new Set();
  while (pool.length && picked.length < limit) {
    let best = -1;
    let bestTier = -Infinity;
    const discoverySlot = edition && [4, 9, 15].includes(picked.length);
    let high = -Infinity;
    for (const [i, item] of pool.entries()) {
      if (edition && item.article.event != null && events.has(item.article.event)) continue;
      const novel = !item.deal && !item.article.following && !familiar.has(item.domain) && !discovered.has(item.domain);
      // Public rules form hard ordering bands. A discovery slot may vary
      // the mix within a band, never undo an explicit lower priority.
      const preference = discoverySlot ? novel : item.article.explicitFollow;
      const tier = (item.article.priority ?? 0) * 2 + Number(Boolean(preference));
      if (tier < bestTier) continue;
      let penalty = 0;
      for (const prior of picked) {
        penalty += Number(prior.domain === item.domain) * 1.45 +
          Number(prior.topic === item.topic) * 0.65 + 2.4 * overlap(prior.tokens, item.tokens);
      }
      const depth = edition ? Math.min(1, (item.article.body_chars || 0) / 2000) : 0;
      const adjusted = item.score + depth - penalty;
      if (
        tier > bestTier || adjusted > high || (adjusted === high &&
          String(item.article.id).localeCompare(String(pool[best].article.id), "en", { numeric: true }) < 0)
      ) {
        bestTier = tier;
        best = i;
        high = adjusted;
      }
    }
    if (best < 0) break;
    const [pick] = pool.splice(best, 1);
    if (discoverySlot && bestTier % 2 === 1) {
      discovered.add(pick.domain);
      pick.reason = "Discovery from " + pick.article.publisher;
    }
    events.add(pick.article.event);
    picked.push(pick);
  }
  return picked.map(({ article, reason }) => ({ ...article, reason }));
}
