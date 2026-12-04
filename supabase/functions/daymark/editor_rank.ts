/** Deterministic, time-bounded story grouping and feedback ranking. */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FRONT_LIMIT = 7;
const PERSONAL_LIMIT = 5;
const STOP = new Set(
  `
  a about after again all an and are as at be been before being but by can could did do
  does for from had has have here how in into is it its live new news now of on one or
  our out over said says say she so some than that the their them there these they this
  to too up us was we were what when where which who will with would you your latest
  report reports updates update video watch more may against amid according two first
`.trim().split(/\s+/),
);

const EQUIVALENTS: Record<string, string> = {
  "u.s.": "america",
  "united states": "america",
  "u.s": "america",
  us: "america",
  "united kingdom": "britain",
  uk: "britain",
  british: "britain",
  eu: "europe",
  "european union": "europe",
  taiwanese: "taiwan",
  iranian: "iran",
  russian: "russia",
  ukrainian: "ukraine",
  canadian: "canada",
  spanish: "spain",
  vessel: "ship",
  vessels: "ship",
  disabled: "disable",
  disables: "disable",
  attempted: "try",
  tried: "try",
  attempting: "try",
  naval: "maritime",
  ballots: "vote",
  voting: "vote",
  raids: "raid",
  arrests: "arrest",
  arrested: "arrest",
};

const aliases = Object.keys(EQUIVALENTS)
  .sort((left, right) => right.length - left.length)
  .map((variant) => variant.replaceAll(".", "\\."))
  .join("|");
const aliasPattern = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${aliases})(?![\\p{L}\\p{N}_])`,
  "gu",
);

export interface EditorialArticle {
  id: number | string;
  title: string;
  excerpt: string;
  publisher: string;
  domain: string;
  topic: string;
  image: string;
  published: string;
  resolved: number;
  priority: number;
  following: number;
  follow_name: string | null;
}

export interface EditorialFeedback {
  id: EditorialArticle["id"];
  domain: string;
  topic: string;
  value: number;
  rated: string;
}

export interface FrontStory {
  lead: EditorialArticle;
  coverage: EditorialArticle[];
}

interface MatchTerms {
  title: Set<string>;
  all: Set<string>;
  moment: number;
  weight: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function currentDay(zone: string, now = new Date()): string {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(zone, formatter);
  }
  const values = Object.fromEntries(
    formatter.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${values.year.padStart(4, "0")}-${values.month}-${values.day}`;
}

export function isEditionDay(day: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

function firstInstantOfDay(day: string, zone: string): number {
  const nominal = Date.parse(`${day}T00:00:00Z`);
  // Search for the earliest UTC millisecond whose local date is the one we
  // want. This also handles zones that advance their clocks at midnight.
  let low = nominal - (26 * HOUR);
  let high = nominal + (26 * HOUR);
  while (low < high) {
    const center = Math.floor((low + high) / 2);
    if (currentDay(zone, new Date(center)) < day) low = center + 1;
    else high = center;
  }
  return low;
}

export function publicationWindow(day: string, now: Date, zone: string) {
  if (!isEditionDay(day) || day > currentDay(zone, now)) {
    throw new RangeError("Choose today or a past date.");
  }
  const tomorrow = new Date(Date.parse(`${day}T00:00:00Z`) + DAY)
    .toISOString().slice(0, 10);
  const end = firstInstantOfDay(tomorrow, zone);
  const cutoff = Math.min(now.getTime(), end);
  return {
    cutoff,
    from: new Date(cutoff - (42 * HOUR)),
    before: new Date(Math.min(cutoff + 1000, end)),
  };
}

function words(text: string): Set<string> {
  const plain = text.toLowerCase().normalize("NFKD")
    .replaceAll(/\p{M}+/gu, "")
    .replaceAll(aliasPattern, (match) => EQUIVALENTS[match]);
  const tokens = plain.match(/[\p{L}\p{N}]+/gu) ?? [];
  const result = new Set<string>();
  for (const token of tokens) {
    if (token.length < 3 || STOP.has(token)) continue;
    const singular = token.length > 4 && /(?<![sui])s$/.test(token)
      ? token.slice(0, -1)
      : token;
    result.add(singular);
  }
  return result;
}

function similarity(
  left: MatchTerms,
  right: MatchTerms,
  weights: Map<string, number>,
): number {
  if (Math.abs(left.moment - right.moment) > (32 * HOUR)) return 0;
  let overlap = 0;
  let weight = 0;
  for (const term of left.title) {
    if (!right.title.has(term)) continue;
    overlap++;
    weight += weights.get(term) ?? 0;
  }
  if (overlap < 2) return 0;
  let score = (2 * weight) / (left.weight + right.weight);
  let support = 0;
  for (const term of left.all) {
    if (right.all.has(term)) support++;
  }
  support -= overlap;
  if (overlap === 2 && (score < 0.57 || support === 0)) return 0;
  if (overlap >= 3 && support >= 2) score += Math.min(0.16, 0.035 * support);
  if (overlap >= 4 && weight / Math.min(left.weight, right.weight) > 0.76) {
    score += 0.10;
  }
  return score >= 0.47 ? score : 0;
}

export function groupStories(
  articles: EditorialArticle[],
): EditorialArticle[][] {
  const counts = new Map<string, number>();
  const terms = new Map<EditorialArticle["id"], MatchTerms>();
  for (const article of articles) {
    const title = words(article.title);
    for (const term of title) counts.set(term, (counts.get(term) ?? 0) + 1);
    terms.set(article.id, {
      title,
      all: new Set([...title, ...words(article.excerpt)]),
      moment: Date.parse(article.published),
      weight: 0,
    });
  }
  const weights = new Map(
    [...counts].map(([term, count]) => [
      term,
      1 + Math.log(1 + articles.length / (1 + count)),
    ]),
  );
  for (const match of terms.values()) {
    for (const term of match.title) match.weight += weights.get(term) ?? 0;
  }

  const clusters: EditorialArticle[][] = [];
  for (const article of articles) {
    const entry = terms.get(article.id)!;
    let best: EditorialArticle[] | undefined;
    let bestScore = 0;
    for (const cluster of clusters) {
      let matches = 0;
      let leaderMatches = false;
      let score = 0;
      for (const member of cluster) {
        const matching = similarity(entry, terms.get(member.id)!, weights);
        if (matching === 0) continue;
        matches++;
        leaderMatches ||= member === cluster[0];
        score = Math.max(score, matching);
      }
      if ((leaderMatches || matches >= 2) && score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }
    if (best) best.push(article);
    else clusters.push([article]);
  }
  return clusters;
}

function compareIds(
  left: EditorialArticle["id"],
  right: EditorialArticle["id"],
): number {
  const first = String(left);
  const second = String(right);
  return first.length - second.length ||
    (first < second ? -1 : Number(first > second));
}

function dispatchTokens(text: string): string[] {
  return text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Repeated dispatches frequently have a different local headline or dateline.
 * Compare long, verbatim opening passages, never a short quote or agency name. */
function dispatchKeys(
  article: Pick<EditorialArticle, "title" | "excerpt">,
): string[] {
  const words = dispatchTokens(article.excerpt);
  // Only the opening can identify the dispatch; a quote near the end of the
  // excerpt is often shared by independently reported pieces.
  const keys: string[] = [];
  for (let i = 0; i <= Math.min(10, words.length - 20); i++) {
    keys.push(words.slice(i, i + 20).join(" "));
  }
  const headline = dispatchTokens(article.title);
  if (headline.length >= 5 && words.length < 20) {
    keys.push("headline:" + headline.join(" ") + "/" + words.join(" "));
  }
  return keys;
}

export function distinctReports<
  T extends Pick<EditorialArticle, "title" | "excerpt">,
>(articles: T[]): T[] {
  const used = new Set<string>();
  return articles.filter((article) => {
    const keys = dispatchKeys(article);
    const repeated = keys.some((key) => used.has(key));
    if (!repeated) keys.forEach((key) => used.add(key));
    return !repeated;
  });
}

export type ReportingSource = Pick<
  EditorialArticle,
  | "id"
  | "title"
  | "domain"
  | "publisher"
  | "resolved"
  | "excerpt"
  | "topic"
  | "published"
>;
export function sourceNote(article: ReportingSource, lead: boolean) {
  const { title, publisher, domain } = article;
  let role: string, question: string;
  if (article.resolved && /(?:^|\.)(?:gov|gov\.uk)$/i.test(domain)) {
    role = "Primary source";
    question = `What does ${publisher} say directly?`;
  } else if (/\b(?:interview(?:s|ed)?|q\s*&\s*a)\b/i.test(title)) {
    role = "Interview";
    question = "What did the people interviewed say?";
  } else if (
    /\b(?:explained|explainer|what to know|why it matters|how it works)\b/i
      .test(title) || /^(?:how|why)\s/i.test(title)
  ) {
    role = "Background";
    question = "What is the background?";
  } else if (/\b(?:in pictures|photo essay|in photos)\b/i.test(title)) {
    role = "Photo report";
    question = "What do the photographs show?";
  } else {
    role = "Reporting";
    question = lead ? "What happened?" : `What does ${publisher} report?`;
  }
  if (title.endsWith("?")) question = title;
  // This is attributed feed text. It is never a generated interpretation.
  return { question, role, contribution: article.excerpt || null };
}

export function frontPage(
  articles: EditorialArticle[],
  cutoff: number,
  publisherKey: (domain: string) => string,
): FrontStory[] {
  const clusters = groupStories(articles);
  const general = clusters.filter((group) =>
    group.some(({ priority }) => priority >= 2)
  );
  if (general.length === 0) {
    general.push(
      ...clusters.slice(0, Math.max(1, clusters.length - PERSONAL_LIMIT)),
    );
  }
  const ranked = general.map((cluster) => {
    const outlet = new Map<string, EditorialArticle>();
    const sorted = cluster.sort((left, right) =>
      right.priority - left.priority ||
      Date.parse(right.published) - Date.parse(left.published) ||
      compareIds(left.id, right.id)
    );
    for (const article of sorted) {
      const key = article.resolved
        ? publisherKey(article.domain)
        : article.publisher;
      if (!outlet.has(key)) outlet.set(key, article);
    }
    const coverage = [...outlet.values()];
    const lead = coverage[0];
    const newest = Math.max(
      ...coverage.map((article) => Date.parse(article.published)),
    );
    const roles = new Set(
      coverage.map((article) => sourceNote(article, article === lead).role),
    );
    const score = Math.log2(coverage.length) * 2 + (roles.size - 1) +
      lead.priority * 1.1 +
      Math.max(0, 1.8 - (cutoff - newest) / (18 * HOUR));
    return { lead, coverage: coverage.slice(0, 8), newest, score };
  });

  const selected: FrontStory[] = [];
  const topics = new Map<string, number>();
  while (ranked.length && selected.length < FRONT_LIMIT) {
    ranked.sort((left, right) => {
      const adjust = (item: typeof left) =>
        item.score - (topics.get(item.lead.topic) ?? 0) * 0.62;
      return adjust(right) - adjust(left) || right.newest - left.newest ||
        compareIds(left.lead.id, right.lead.id);
    });
    const { lead, coverage } = ranked.shift()!;
    topics.set(lead.topic, (topics.get(lead.topic) ?? 0) + 1);
    selected.push({ lead, coverage });
  }
  return selected;
}

export function isShoppingDeal(title: string): boolean {
  return /\b(?:best .{0,45}deals|(?:black friday|cyber monday) (?:deals|sales|discounts)|on sale|lowest price|deal of the day|\d+% off)\b/i
    .test(title);
}

/** Leave sales listings and interactive games out of the daily paper. */
export function routinePromotion(title: string): boolean {
  return /\b(?:best\b.{0,65}\bdeals|(?:black friday|cyber monday)\b.{0,35}\bdeals|deals (?:we.ve found|on .+? for)|(?:league|table|score) predictor\b.{0,65}\b(?:play|try|predict)|(?:play|try) (?:our |the )?(?:table|league|score) predictor)\b/i.test(title);
}

type PublishedLead = Pick<EditorialArticle, "id" | "title">;

export function freshReports<T extends PublishedLead>(reports: T[], previous: PublishedLead[]): T[] {
  const ids = new Set(previous.map(item => String(item.id)));
  const headline = (title: string) => dispatchTokens(title).join(" ");
  const titles = new Set(previous.map(item => headline(item.title)).filter(Boolean));
  return reports.filter(item => !ids.has(String(item.id)) && !titles.has(headline(item.title)) && !routinePromotion(item.title));
}

export function personalPage(
  articles: EditorialArticle[],
  shown: Set<string>,
  followedTopics: Set<string>,
  feedback: EditorialFeedback[],
  cutoff: number,
  fewerDeals = false,
): { articleId: EditorialArticle["id"]; reason: string }[] {
  const sourceSignal = new Map<string, number>();
  const topicSignal = new Map<string, number>();
  const muted = new Set<string>();
  for (const rating of feedback) {
    const days = Math.max(0, (cutoff - Date.parse(rating.rated)) / DAY);
    const contribution = rating.value * (0.5 ** (days / 30));
    sourceSignal.set(
      rating.domain,
      (sourceSignal.get(rating.domain) ?? 0) + contribution,
    );
    topicSignal.set(
      rating.topic,
      (topicSignal.get(rating.topic) ?? 0) + contribution,
    );
    if (rating.value === -1) muted.add(String(rating.id));
  }

  const candidates = [];
  for (const article of articles) {
    const id = String(article.id);
    const followsTopic = followedTopics.has(article.topic);
    if (
      shown.has(id) || muted.has(id) || routinePromotion(article.title)
    ) continue;
    const age = Math.max(0, (cutoff - Date.parse(article.published)) / HOUR);
    const publisher = sourceSignal.get(article.domain) ?? 0;
    const topic = topicSignal.get(article.topic) ?? 0;
    const score = 1.8 * article.following + Number(followsTopic) +
      0.95 * Math.tanh(publisher / 2) + 0.85 * Math.tanh(topic / 2) +
      Math.max(0, 1.8 - age / 20);
    const reason = article.following
      ? `You follow ${article.follow_name ?? article.publisher}`
      : `You follow ${article.topic}`;
    const discovery = !article.following && !followsTopic;
    const deal = isShoppingDeal(article.title);
    if (discovery && (!article.title.trim() || !article.resolved || deal)) {
      continue;
    }
    candidates.push({
      article,
      score: score - (deal && fewerDeals ? 8 : 0),
      reason,
      discovery,
    });
  }

  const selected: { articleId: EditorialArticle["id"]; reason: string }[] = [];
  const counts = new Map<string, number>();
  const hasDiscovery = candidates.some((item) => item.discovery);
  while (selected.length < PERSONAL_LIMIT) {
    const personal = candidates.filter((item) => !item.discovery);
    const discover = hasDiscovery &&
      (selected.length === PERSONAL_LIMIT - 1 || !personal.length);
    const pool = discover
      ? candidates.filter((item) => item.discovery)
      : personal;
    if (!pool.length) break;
    pool.sort((left, right) => {
      const adjust = (item: typeof left) =>
        item.score - (counts.get(item.article.domain) ?? 0) * 2.0;
      return adjust(right) - adjust(left) ||
        compareIds(left.article.id, right.article.id);
    });
    const pick = pool[0];
    candidates.splice(candidates.indexOf(pick), 1);
    const { article, reason } = pick;
    counts.set(article.domain, (counts.get(article.domain) ?? 0) + 1);
    selected.push({
      articleId: article.id,
      reason: discover ? `Discovery from ${article.publisher}` : reason,
    });
    if (discover) break;
  }
  return selected;
}
