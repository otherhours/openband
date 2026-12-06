export const offline = window.OpenbandOffline;

export const pilot = Boolean(window.OpenbandPilot?.active());

export const storageKey = (name) => (pilot ? `openband.pilot.${name}` : name);

export const articles = new Map();

export const archiveStates = new Map();

export function remember(article) {
  articles.set(article.id, article);
  return article;
}

export function httpURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

export const plural = (count, label, many = label + 's') => `${count} ${count === 1 ? label : many}`;

export const shortDate = (day) => formatDate(day, { month: 'short', day: 'numeric', year: 'numeric' });

export const formatDate = (day, options) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

export function locationFor(params = {}) {
  const query = new URLSearchParams();
  if (pilot) query.set('demo', '1');
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  if (offline) return `#?${query}`;
  return query.size ? `/app?${query}` : '/app';
}

export function routeQuery(href) {
  const url = new URL(href, location.href);
  return offline ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
}

export function pageParams() {
  return Object.fromEntries(routeQuery(location.href));
}

export function articlePath(article, context = {}) {
  return locationFor({ ...context, article: article.id });
}

export function editionKey(day, personal) {
  return day + (personal ? '/for-you' : '/edition');
}

export function editionItems(edition, personal) {
  if (personal)
    return edition.recommendations.map((article) => ({
      id: article.id,
      title: article.title,
      topic: article.topic,
      excerpt: article.excerpt,
      lead: article,
      reason: article.reason,
      sourceCount: 1,
      href: articlePath(article, { date: edition.day, view: 'for-you' }),
    }));
  return edition.stories.map((story) => {
    const lead = story.coverage[0];
    const dossier = locationFor({ date: edition.day, story: story.id });
    const multi = story.coverage.length > 1;

    const articleHref = lead
      ? articlePath(lead, { date: edition.day, story: story.id, view: 'front-page' })
      : dossier;
    return {
      id: story.id,
      title: story.title,
      topic: story.topic,
      excerpt: story.excerpt,
      credit: story.credit,
      image: story.image || lead?.image,
      lead,
      multi,
      saved: story.saved,
      coverageHref: multi ? dossier : '',
      sourceCount: story.coverage.length,
      href: articleHref,
    };
  });
}

export function editionBack(day) {
  return day
    ? 'Back to ' + formatDate(day, { month: 'short', day: 'numeric' }) + ' edition'
    : 'Back to today';
}

export const readingSizes = { compact: 'Compact', standard: 'Standard', large: 'Large' };

export function astronomyPicture(article) {
  return httpURL(article.url)?.hostname === 'science.nasa.gov' && String(article.title).slice(0, 5).toUpperCase() === 'APOD:';
}
