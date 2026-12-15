import { evaluator } from './relevance.js';
import { rankPicks } from './recommendations.js';

const key = value => String(value ?? '').trim().toLowerCase();
const salientDetails = /[+−-]?\p{N}+(?:[.,]\p{N}+)*%?|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent|no|not|never|cannot|without)\b|n['’]t\b/gu;
const event = item => {
  const title = key(item.title);
  // High word overlap can hide a correction, changed tally or reversal.
  const details = [...(title.match(salientDetails) || []), ...(title.match(outcome) || [])];
  return { title, details: details.join(' '), words: new Set(title.match(/[\p{L}\p{N}]{4,}/gu) || []) };
};
function sameEvent(a, b) {
  if (a.title && a.title === b.title) return true;
  if (a.details !== b.details || a.words.size < 4 || b.words.size < 4) return false;
  let common = 0;
  for (const word of a.words) if (b.words.has(word)) common++;
  return common / Math.max(a.words.size, b.words.size) >= 0.8;
}

// A shared ID or substantial subject overlap anchors a monitor. Only a changed
// detail or outcome is enough evidence to bring it back into the selection.
const outcome = /\b(approves?|approved|rejects?|rejected|blocked|blocks|overturns?|reverses?|signed|passes|wins|loses|cancels?|resigns?|withdraws?|recalls?)\b/g;
function progress(subject, story, prior) {
  const sameId = String(story.id) === prior.id;
  let common = 0;
  for (const word of subject.words) if (prior.words.has(word)) common++;
  if (!sameId && (common < 3 || common / Math.max(subject.words.size, prior.words.size) < 0.55)) return null;
  const changed = subject.details !== prior.details;
  return changed ? 'update' : 'repeat';
}

// Opens are useful for avoiding repeats. Only deliberate endorsements and
// retrospective judgments train affinities. Curiosity cancels implicit saves.
function learningSignals(history) {
  return history.flatMap(s => {
    const rating = s.worth || s.rating || (s.intent === 'matters' ? 1 : 0);
    const saved = s.saved && !s.intent;
    if ((!rating && !saved) || s.intent === 'skip' || s.intent === 'curious') return [];
    return [{ id: s.id, title: s.title, topic: s.topic, publisher: s.publisher,
      updated_at: s.updated_at, rating, saved }];
  });
}

export function selectEdition(stories, profile = {}, now = Date.now(), limit = 6) {
  const assess = evaluator(profile, now);
  const followed = new Set((profile.publishers || []).map(key));
  const history = profile.signals || [];
  const signals = learningSignals(history);
  const consumed = history.filter(s => s.opened || s.compared || s.saved || s.rating || s.worth || s.intent === 'skip');
  const seen = new Set(consumed.map(s => String(s.id)));
  const familiar = new Set([...followed, ...signals.filter(s => !(s.rating < 0)).map(s => key(s.publisher))]);
  const seenEvents = consumed.map(event);
  const monitors = history.filter(s => s.intent === 'updates').map(s => ({ ...event(s), id: s.id }));
  const candidates = [], omitted = [];
  const eligible = [];
  for (const story of stories) {
    const articles = story.articles || [];
    const subject = event(story);
    const id = String(story.id);
    const exact = monitors.find(prior => prior.id === id);
    const change = exact ? progress(subject, story, exact) : monitors.map(prior => progress(subject, story, prior)).find(Boolean);
    const decision = assess(story, change === 'update');
    const reason = decision.excluded ? decision.reason : change === 'repeat' ? 'Waiting for a meaningful change'
      : (change !== 'update' && (seen.has(id) || articles.some(article => seen.has(String(article.id)))) ||
        seenEvents.some(prior => sameEvent(subject, prior))) ? 'Already seen or similar coverage' : '';
    if (reason) {
      omitted.push({ item: story, reason });
      continue;
    }
    eligible.push({ story, subject, decision, id, articles });
  }
  // Choose the representative within a duplicate group by explicit preference
  // first. Shared prominence only breaks ties within a preference level.
  eligible.sort((a, b) => b.decision.priority - a.decision.priority ||
    (b.story.rank || 0) - (a.story.rank || 0) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  const editionEvents = [];
  for (const { story, subject, decision, id, articles } of eligible) {
    if (editionEvents.some(prior => sameEvent(subject, prior))) {
      omitted.push({ item: story, reason: 'Similar coverage in this edition' });
      continue;
    }
    editionEvents.push(subject);
    const publisher = story.title_source || story.source || articles[0]?.source || 'Unknown publisher';
    const followedArticle = articles.find(article => followed.has(key(article.source)));
    candidates.push({
      id, title: story.title, topic: story.topic || 'general',
      publisher, domain: key(publisher), published: story.last_published || story.published,
      following: followed.has(key(publisher)) || !!followedArticle,
      follow_name: followed.has(key(publisher)) ? publisher : followedArticle?.source,
      importance: Math.tanh((story.rank || 0) / 10) + decision.value,
      event: id, original: story, decision, priority: decision.priority,
      explicitFollow: decision.dimensions.relevance || !!followedArticle,
    });
  }
  const options = { topics: profile.topics || [], now, limit, edition: true };
  // Seen items have already been removed above. A positive pre-read decision
  // and a changed headline under a stable ID must remain eligible.
  const affinity = signals.map(s => ({ ...s, affinityOnly: true }));
  const picks = rankPicks(candidates, affinity, options);
  const chosen = item => picks.some(pick => pick.id === item.id);
  const supplement = (predicate, index) => rankPicks(candidates.filter(item =>
    item.priority >= picks[index].priority && !chosen(item) && predicate(item)),
    affinity, { ...options, limit: 1 })[0];
  if (picks.length === 6) {
    const interests = new Set([...options.topics, ...signals.filter(s => s.rating > 0 || s.saved).map(s => s.topic)]);
    const different = item => !interests.has(item.topic);
    if (interests.size && !picks.some(different)) {
      const extra = supplement(different, 4);
      if (extra) picks[4] = { ...extra, reason: 'Explore another topic · ' + extra.topic };
    }
    const unfamiliar = item => (item.original.articles || []).find(a => a.source && !familiar.has(key(a.source)));
    if (familiar.size && !picks.some(unfamiliar)) {
      const extra = supplement(unfamiliar, 5);
      if (extra) picks[5] = { ...extra, reason: 'Coverage from ' + unfamiliar(extra).source };
    }
  }
  for (const item of candidates) {
    if (!chosen(item)) omitted.push({ item: item.original, reason: item.decision.priority < 0
      ? item.decision.reason : 'Outside this selection after ranking and variety checks' });
  }
  const selected = picks.map(({ original, reason, decision }) => ({
    ...original, reason: decision.reason || reason, depth: decision.depth,
  }));
  return { selected, omitted };
}

export function pickStories(stories, profile, now) {
  return selectEdition(stories, profile, now).selected;
}
