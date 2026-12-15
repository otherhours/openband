import { rankPicks } from './recommendations.js';

const key = value => String(value ?? '').trim().toLowerCase();
const salientDetails = /[+−-]?\p{N}+(?:[.,]\p{N}+)*%?|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent|no|not|never|cannot|without)\b|n['’]t\b/gu;
const event = item => {
  const title = key(item.title);
  // High word overlap can hide a correction, changed tally or reversal.
  const details = title.match(salientDetails) || [];
  return { title, details: details.join(' '), words: new Set(title.match(/[\p{L}\p{N}]{4,}/gu) || []) };
};
function sameEvent(a, b) {
  if (a.title && a.title === b.title) return true;
  if (a.details !== b.details || a.words.size < 4 || b.words.size < 4) return false;
  let common = 0;
  for (const word of a.words) if (b.words.has(word)) common++;
  return common / Math.max(a.words.size, b.words.size) >= 0.8;
}

/** Rank complete clusters. Outlet ratings and political labels are never signals. */
export function pickStories(stories, profile = {}, now = Date.now()) {
  const muted = new Set((profile.muted || []).map(key));
  const followed = new Set((profile.publishers || []).map(key));
  const signals = (profile.signals || []).filter(s => s.rating || s.saved || s.opened || s.compared)
    .map(s => ({ ...s, id: String(s.id), position: s.opened || s.compared ? 0.7 : 0 }));
  const seen = new Set(signals.map(s => s.id));
  const familiar = new Set([...followed, ...signals.filter(s => !(s.rating < 0)).map(s => key(s.publisher))]);
  const seenEvents = signals.map(event);
  const candidates = [];
  // Select the strongest cluster when two groups have almost identical headlines.
  const ordered = [...stories].sort((a, b) => (b.rank || 0) - (a.rank || 0) ||
    String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
  for (const story of ordered) {
    const articles = story.articles || [];
    const subject = event(story);
    if (muted.has(key(story.topic)) || seen.has(String(story.id)) ||
        articles.some(article => seen.has(String(article.id))) ||
        seenEvents.some(prior => sameEvent(subject, prior))) continue;
    seenEvents.push(subject);
    const publisher = story.title_source || articles[0]?.source || 'Unknown publisher';
    const followedArticle = articles.find(article => followed.has(key(article.source)));
    candidates.push({
      id: String(story.id), title: story.title, topic: story.topic || 'general',
      publisher, domain: key(publisher), published: story.last_published,
      following: followed.has(key(publisher)) || !!followedArticle,
      follow_name: followed.has(key(publisher)) ? publisher : followedArticle?.source,
      importance: Math.tanh((story.rank || 0) / 10),
      event: String(story.id), original: story,
    });
  }
  const options = { topics: profile.topics || [], now, limit: 6, edition: true };
  const picks = rankPicks(candidates, signals, options);
  // Keep four relevance picks. Use the remaining places to widen the topic
  // and outlet mix where the pool permits it. Never infer a reader's politics.
  const chosen = item => picks.some(pick => pick.id === item.id);
  const supplement = predicate => rankPicks(candidates.filter(item => !chosen(item) && predicate(item)),
    signals, { ...options, limit: 1 })[0];
  if (picks.length === 6) {
    const interests = new Set([...options.topics, ...signals.filter(s => s.rating > 0 || s.saved).map(s => s.topic)]);
    const different = item => !interests.has(item.topic);
    if (interests.size && !picks.some(different)) {
      const extra = supplement(different);
      if (extra) picks[4] = { ...extra, reason: 'Explore another topic · ' + extra.topic };
    }
    const unfamiliar = item => (item.original.articles || []).find(a => a.source && !familiar.has(key(a.source)));
    if (familiar.size && !picks.some(unfamiliar)) {
      const extra = supplement(unfamiliar);
      if (extra) picks[5] = { ...extra, reason: 'Coverage from ' + unfamiliar(extra).source };
    }
  }
  return picks.map(({ original, reason }) => ({ ...original, reason }));
}
