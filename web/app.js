const main = document.querySelector('#main');
const navigation = document.querySelector('#navigation');
const footerSources = document.querySelector('#footer-sources');
const toast = document.querySelector('#toast');
const articles = new Map();
const archiveStates = new Map();
const icons = {
  wave: '<path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4"/>',
  dial: '<path d="M3 17a9 9 0 0 1 18 0M12 15l4-6M4 20h16"/>',
  book: '<path d="M3 4c3-1 6 0 9 2 3-2 6-3 9-2v14c-3-1-6 0-9 2-3-2-6-3-9-2zM12 6v14"/>',
  layers: '<path d="m3 9 9-5 9 5-9 5zM4 13l8 4 8-4M4 17l8 4 8-4"/>',
  shuffle: '<path d="M3 6h2c5 0 8 12 13 12h3m-4-4 4 4-4 4M3 18h2c2 0 4-2 5-4m4-5c1-2 3-3 5-3h2m-4-4 4 4-4 4"/>',
  sliders: '<path d="M4 6h6m6 0h4M4 12h11m4 0h1M4 18h2m6 0h8"/><circle cx="13" cy="6" r="2.5"/><circle cx="17" cy="12" r="2.5"/><circle cx="9" cy="18" r="2.5"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"/>',
  left: '<path d="m12 5-7 7 7 7M5 12h14"/>',
  previous: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  downChevron: '<path d="m6 9 6 6 6-6"/>',
  external: '<path d="M13 5h6v6m0-6-9 9"/><path d="M19 13v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4"/>',
  bookmark: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1Z"/>',
  refresh: '<path d="M20 4v5h-5m5 0a8 8 0 0 0-13.5-2M4 20v-5h5m-5 0a8 8 0 0 0 13.5 2"/>',
  up: '<path d="M7 10v9H4v-9h3Zm0 1 4-7h1a2 2 0 0 1 2 2v3h4a2 2 0 0 1 2 2.5l-1.2 6A2 2 0 0 1 17 19H7"/>',
  down: '<path d="M7 14V5H4v9h3Zm0-1 4 7h1a2 2 0 0 0 2-2v-3h4a2 2 0 0 0 2-2.5l-1.2-6A2 2 0 0 0 17 5H7"/>',
  archive: '<path d="M4 5h16v4H4zm1 4v10h14V9m-9 4h4"/>',
  calendar: '<path d="M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm-1 4h16M8 4v4m8-4v4"/>',
  signOut: '<path d="M10 17l5-5-5-5m5 5H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7"/>',
};
const glyph = (name) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const plural = (count, label, many = label + 's') => `${count} ${count === 1 ? label : many}`;
const formatDate = (day, options) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
  .format(new Date(`${day}T12:00:00Z`));
const shortDate = (day) => formatDate(day, { month: 'short', day: 'numeric', year: 'numeric' });
let renderToken = 0;
let toastTimer;
let refreshPromise;
let session;
let pageRequest;
let readerRequest;
const offline = window.OpenbandOffline;
const pilot = Boolean(window.OpenbandPilot?.active());
const storageKey = (name) => pilot ? `openband.pilot.${name}` : name;
const pilotLink = '<a href="/app?demo=1" class="action-button">Explore sample editions</a>';

history.scrollRestoration = 'manual';
history.replaceState({ ...(history.state || {}), scroll: history.state?.scroll || 0 }, '');

function locationFor(params = {}) {
  const query = new URLSearchParams();
  if (pilot) query.set('demo', '1');
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  if (offline) return `#?${query}`;
  return query.size ? `/app?${query}` : '/app';
}

function routeQuery(href) {
  const url = new URL(href, location.href);
  return offline ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
}

function pageParams() {
  return Object.fromEntries(routeQuery(location.href));
}

function httpURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

// This cache lives only in the open reader tab. Auth and transient job results
// always come from the server. Store snapshots because rendering mutates articles.
const responses = new Map();
let cacheRevision = 0;
let lastPreferences;
function forgetPreferences() {
  lastPreferences = undefined;
  try { sessionStorage.removeItem('openband.preferences'); } catch { /* Optional storage. */ }
}
const changes = !pilot && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('openband.reader-changes') : null;

function invalidate(path) {
  cacheRevision++;
  if (path.startsWith('auth/')) {
    pickBatches.clear();
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(storageKey('openband.picks.'))) sessionStorage.removeItem(key);
      }
    } catch { /* Storage is optional. */ }
  }
  if (/^(auth\/|feeds(?:\/|$)|topics$|paywalls$|preferences\/)/.test(path)) forgetPreferences();
  const progress = path.match(/^articles\/(\d+)\/progress$/);
  for (const key of responses.keys()) {
    if (progress && key !== 'following' && key !== 'articles/' + progress[1]) continue;
    if (path.startsWith('threads/') && key !== 'following' && !key.startsWith('threads/')) continue;
    if (path === 'decisions/import' && !key.startsWith('edition')) continue;
    if (key.endsWith('/reader') && !path.startsWith('auth/') && path !== 'refresh' &&
        path !== key.replace('/reader', '/archive')) continue;
    responses.delete(key);
  }
}

function changed(path) {
  invalidate(path);
  changes?.postMessage(path);
}

if (changes) changes.onmessage = event => {
  if (typeof event.data !== 'string') return;
  invalidate(event.data);
  if (event.data.startsWith('auth/')) location.reload();
};

function keep(path, result, ttl) {
  responses.delete(path);
  responses.set(path, { value: structuredClone(result), expires: Date.now() + ttl });
  if (responses.size > 48) responses.delete(responses.keys().next().value);
}

function lifetime(path) {
  if (path === 'edition') return 60_000;
  if (path.startsWith('edition?') || /^articles\/\d+(\/reader)?$/.test(path)) return 15 * 60_000;
  if (['preferences', 'following', 'saved', 'saved?stories=1'].includes(path) || path.startsWith('threads/')) return 60_000;
  if (path === 'refresh') return 30_000;
  return 0;
}

async function api(path, payload, signal) {
  if (pilot) return window.OpenbandPilot.api(path, payload, signal);
  const reader = /^articles\/\d+\/reader$/.test(path);
  const ttl = payload === undefined || reader ? lifetime(path) : 0;
  const revision = cacheRevision;
  const cached = ttl && responses.get(path);
  signal?.throwIfAborted();
  if (cached && cached.expires > Date.now()) return structuredClone(cached.value);
  const data = await requestApi(path, payload, signal);
  if (payload !== undefined && !reader) changed(path);
  if (ttl && revision === cacheRevision && (!reader || data.status === 'ready') &&
      (path !== 'refresh' || ['idle', 'done'].includes(data.status))) {
    keep(path, data, ttl);
    // Clicking the lead uses the dated URL for the issue just loaded on Today.
    if (path === 'edition' && data.edition?.day) {
      keep('edition?date=' + data.edition.day, data, lifetime('edition?'));
    }
  }
  return data;
}

async function requestApi(path, payload, signal) {
  const options = payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  };
  const response = await fetch(`/api/${path}`, { ...options, signal });
  if (response.ok) return response.json();
  if (response.status === 401 && !signal?.aborted && session?.enabled && session.authenticated && !path.startsWith('auth/')) {
    showSignIn('Your session ended. Sign in again.');
  }
  const data = await response.json().catch(() => ({}));
  const error = new Error(data.error || 'The request could not be completed.');
  error.status = response.status;
  throw error;
}

function notify(message) {
  if (session?.enabled && !session.authenticated) return;
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add('shown');
  toastTimer = setTimeout(() => toast.classList.remove('shown'), 4200);
}

function nav(url, detail = false, restore = null) {
  const previous = offline ? location.hash || locationFor() : location.pathname + location.search;
  if (url === previous) return;
  window.OpenbandReading?.leave();
  const leaving = { ...history.state, scroll: window.scrollY,
    focus: document.activeElement?.id || null,
  };
  history.replaceState(leaving, '');
  let next = restore || { scroll: 0 };
  if (detail) {
    const editionReturn = dial?.items.length
      ? { url: previous, scroll: leaving.scroll, focus: leaving.focus, tunedId: leaving.tunedId }
      : leaving.editionReturn;
    next = { ...next, back: previous, editionReturn };
  }
  history.pushState(next, '', url);
  window.scrollTo(0, 0);
  render({ focus: true, restore });
}

function remember(article) {
  articles.set(article.id, article);
  return article;
}

function link(label, href, className = '', details = false, id = '') {
  return `<a href="${escape(href)}" data-nav${details ? ' data-detail' : ''}${id ? ` id="${id}"` : ''} class="${className}">${label}</a>`;
}

function external(label, url, className = '') {
  const target = httpURL(url);
  return target ? `<a class="${className}" href="${escape(target.href)}" target="_blank" rel="noopener noreferrer">${label}${glyph('external')}</a>` : '';
}

function navBar(params) {
  const active = params.page || (params.view === 'for-you' ? 'personal' : 'edition');
  const routes = [
    ['edition', 'Today', 'dial', {}], ['personal', 'For you', 'spark', { view: 'for-you', date: params.date }],
    ['library', 'Library', 'bookmark', { page: 'saved' }], ['sources', 'Sources', 'sliders', { page: 'sources' }],
  ];
  const section = ['saved', 'following'].includes(active) ? 'library' : active === 'picks' ? 'personal' : active;
  navigation.innerHTML = routes.map(([key, label, icon, route]) =>
    `<a href="${escape(locationFor(route))}" data-nav ${section === key ? 'aria-current="page"' : ''}>${glyph(icon)}${label}</a>`).join('');
  document.querySelector('#header-utility').innerHTML = pilot && !offline ? '<a href="/" class="quiet-button">Exit sample</a>' : session.enabled
    ? '<details class="options-menu"><summary>Account</summary><div class="menu-panel"><button class="quiet-button" data-action="sign-out">Sign out</button></div></details>' : '';
}

function libraryTabs(page) {
  return `<nav class="library-tabs" aria-label="Library sections">${['saved', 'following'].map(key =>
    `<a data-nav href="${escape(locationFor({page:key}))}" ${page === key ? 'aria-current="page"' : ''}>${key === 'saved' ? 'Saved' : 'Followed stories'}</a>`).join('')}</nav>`;

}

async function loadSession() {
  try {
    const state = await api('auth/session');
    if (typeof state?.enabled !== 'boolean' || typeof state.authenticated !== 'boolean') {
      throw new Error('Invalid session response.');
    }
    session = state;
  } catch (error) {
    if (error.status === 404) {
      session = { enabled: false, authenticated: false };
    } else {
      main.innerHTML = `<section class="sign-in-page" aria-labelledby="auth-title">
        <h1 id="auth-title">Openband is unavailable</h1>
        <p class="quiet">Try again in a moment.</p>
        <button class="primary" type="button" data-action="retry-session">Try again</button> ${pilotLink}
      </section>`;
      return;
    }
  }
  if (!pilot && (!session.enabled || session.authenticated)) {
    try {
      const settings = JSON.parse(sessionStorage.getItem('openband.preferences'));
      if (settings && ['feeds', 'topics', 'following', 'paywalls'].every(key => Array.isArray(settings[key]))) lastPreferences = settings;
    } catch { /* Optional storage. */ }
  } else if (!pilot) forgetPreferences();
  await render();
}

function signInPage(message) {
  return `<section class="sign-in-page" aria-labelledby="auth-title">
    <div class="sign-in-art cover-receiver" aria-hidden="true"></div><div class="sign-in-copy"><div class="kicker"><span class="signal-bars" aria-hidden="true"></span>Personal receiver</div><h1 id="auth-title">Tune <em>in.</em></h1><p class="quiet">Sign in for your daily edition.</p>
    <form id="sign-in" class="sign-in-form" action="/api/auth/sign-in" method="post">
      <label for="sign-in-email">Email</label>
      <input id="sign-in-email" name="email" type="email" autocomplete="username" maxlength="320" required>
      <label for="sign-in-password">Password</label>
      <input id="sign-in-password" name="password" type="password" autocomplete="current-password" required>
      <p class="sign-in-status" role="alert"${message ? '' : ' hidden'}>${escape(message)}</p>
      <button class="primary" type="submit">Sign in</button>
    </form>${pilotLink}</div>
  </section>`;
}

function showSignIn(message = '') {
  invalidate('auth/session');
  session = { enabled: true, authenticated: false };
  articles.clear();
  archiveStates.clear();
  clearTimeout(toastTimer);
  toast.textContent = '';
  toast.classList.remove('shown');
  render({ focus: true, signInMessage: message });
}

function backLink(target, label) {
  return `<a class="back-link" href="${escape(target)}" data-nav data-back>${glyph('left')}${label}</a>`;
}

function empty(message, description, action = '') {
  return `<div class="empty"><h2>${escape(message)}</h2><p>${escape(description)}</p>${action}</div>`;
}

function articlePath(article, context = {}) {
  return locationFor({ ...context, article: article.id });
}

function control(kind, article, label, icon, pressed) {
  return `<button type="button" class="icon-button" data-action="${kind}" data-id="${article.id}" aria-label="${label}" title="${label}"${pressed === undefined ? '' : ` aria-pressed="${Boolean(pressed)}"`}>${glyph(icon)}</button>`;
}

function feedbackButtons(article) {
  return control('like', article, 'Show me more like this', 'up', article.rating === 1)
    + control('dislike', article, 'Show me less like this', 'down', article.rating === -1);
}

function storyReaction(label, value, next = '', extraId = '', selected) {
  const action = extraId ? 'rate-pick' : 'decide';
  return `<fieldset class="story-reaction"><legend>${escape(label)}</legend>
    <div class="reaction-options">${[['Like', 1], ['Neutral', 0], ['Dislike', -1]].map(([text, rating]) =>
      `<button type="button" class="action-button" data-action="${action}" data-id="${extraId}" data-value="${value}" data-rating="${rating}" aria-pressed="${selected === rating}" data-next="${escape(next)}">${text}</button>`).join('')}</div>
    </fieldset>`;
}

function cardReaction(value, rating, id) {
  const label = rating === 1 ? 'Liked' : rating === -1 ? 'Disliked' : rating === 0 ? 'Neutral' : 'Rate story';
  return `<details class="skip-story"><summary class="quiet-button" id="rate-story-${id}">${label}</summary>
    ${storyReaction('How was this story?', value || 'Passed', '', '', rating)}
    ${value ? '<button type="button" class="quiet-button" data-action="decide" data-value="">Undo</button>' : ''}
  </details>`;
}

function bookmark(article) {
  return `<div class="article-controls" data-controls>
    ${control('save', article, article.saved ? 'Remove saved article' : 'Save article', 'bookmark', article.saved)}
  </div>`;
}

const printForTopic = {
  World: 'world', 'U.S.': 'metro', Politics: 'metro', Business: 'world',
  Technology: 'receiver', Science: 'space', Climate: 'field', Culture: 'stage', Sports: 'field',
};
const channelNumber = (position) => String(position + 1).padStart(2, '0');
let dial;
let readingLog = {};
try {
  const historyLog = JSON.parse(localStorage.getItem(storageKey('daymark.opened.v1')));
  if (historyLog && typeof historyLog === 'object' && !Array.isArray(historyLog)) readingLog = historyLog;
} catch { /* The session still tracks opened stories in memory. */ }

let decisions = {};
try { decisions = JSON.parse(localStorage.getItem(storageKey('openband.decisions.v1'))) || {}; } catch { /* Use memory. */ }
let importingDecisions;
function importDecisions() {
  if (importingDecisions) return importingDecisions;
  importingDecisions = (async () => {
    const flag = storageKey('openband.decisions.imported.v1');
    try { if (localStorage.getItem(flag)) return true; } catch { /* Storage is optional. */ }
    const entries = [];
    for (const [key, values] of Object.entries(decisions)) {
      if (!/^\d{4}-\d{2}-\d{2}\/(edition|for-you)$/.test(key) || !values || typeof values !== 'object') continue;
      for (const [id, value] of Object.entries(values)) {
        if (/^\d+$/.test(id) && ['Read', 'Passed', 'Saved'].includes(value)) entries.push({ key, id, value });
      }
    }
    for (let offset = 0; offset < entries.length; offset += 200) {
      const batch = {};
      for (const { key, id, value } of entries.slice(offset, offset + 200)) (batch[key] ??= {})[id] = value;
      await api('decisions/import', { decisions: batch });
    }
    try { localStorage.setItem(flag, '1'); } catch { /* The import is idempotent. */ }
    return true;
  })().catch(() => {
    importingDecisions = null;
    return false;
  });
  return importingDecisions;
}

function applyEditionDecisions(edition, imported) {
  if (!edition?.decisions) return;
  for (const [key, values] of Object.entries(edition.decisions)) {
    decisions[key] = imported ? values : { ...decisions[key], ...values };
  }
  try { localStorage.setItem(storageKey('openband.decisions.v1'), JSON.stringify(decisions)); } catch { /* Keep in memory. */ }
}

function editionKey(day, personal) { return day + (personal ? '/for-you' : '/edition'); }
function currentItem(button) {
  const params = pageParams();
  if (button.closest('.paper-feature, .updates-panel')) return null;
  if (params.date && (params.story || (params.article && params.view === 'for-you'))) {
    return { key: editionKey(params.date, params.view === 'for-you'), id: params.view === 'for-you' ? params.article : params.story };
  }
  if (main.querySelector('.receiver') && dial) {
    const index = button.closest('[data-lineup]')?.dataset.lineup ?? dial.selected;
    return { key: dial.key, id: dial.items[index].id };
  }
}
async function decide(item, value, rating) {
  if (!item) return;
  try {
    const latest = localStorage.getItem(storageKey('openband.decisions.v1'));
    if (latest) decisions = JSON.parse(latest) || {};
  } catch { /* Use the current in-memory decisions. */ }
  await api('decisions', { key: item.key, id: Number(item.id), value, rating });
  const log = decisions[item.key] ??= {};
  if (value) log[item.id] = value;
  else delete log[item.id];
  try { localStorage.setItem(storageKey('openband.decisions.v1'), JSON.stringify(decisions)); } catch { /* Use memory. */ }
}
function recordOpened(params) {
  const id = params.view === 'for-you' ? params.article : params.story;
  if (!params.date || !id) return;
  const key = params.date + (params.view === 'for-you' ? '/for-you' : '/edition');
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  opened.add(String(id));
  readingLog[key] = [...opened];
  try { localStorage.setItem(storageKey('daymark.opened.v1'), JSON.stringify(readingLog)); } catch { /* Keep this visit. */ }
}

function editionItems(edition, personal) {
  if (personal) return edition.recommendations.map((article) => ({
    id: article.id, title: article.title, topic: article.topic, excerpt: article.excerpt,
    lead: article, reason: article.reason, sourceCount: 1,
    href: articlePath(article, { date: edition.day, view: 'for-you' }),
  }));
  return edition.stories.map((story) => {
    const lead = story.coverage[0];
    const dossier = locationFor({ date: edition.day, story: story.id });
    const multi = story.coverage.length > 1;

    const articleHref = lead ? articlePath(lead, { date: edition.day, story: story.id, view: 'front-page' }) : dossier;
    return {
      id: story.id, title: story.title, topic: story.topic, excerpt: story.excerpt, credit: story.credit,
      image: story.image || lead?.image, lead, multi, saved: story.saved, coverageHref: multi ? dossier : '',
      sourceCount: story.coverage.length,
      href: articleHref,
    };
  });
}

function topicTag(topic) {
  const print = Object.hasOwn(printForTopic, topic) ? printForTopic[topic] : 'receiver';
  return `<span class="topic-tag tone-${print}"><i aria-hidden="true"></i>${escape(topic)}</span>`;
}

function tunedStory() {
  const { items, personal } = dial;
  const item = items[0];
  const art = Object.hasOwn(printForTopic, item.topic) ? printForTopic[item.topic] : 'receiver';
  const publisher = item.credit || item.lead?.publisher;
  const decision = decisions[dial.key]?.[item.id];

  return `<div class="cover-art cover-${art}" aria-hidden="true"></div>
    <div class="tuned-copy">
      <div class="tuned-meta"><span class="on-air">${glyph('wave')} ${personal ? 'Personal pick' : 'The lead'}</span>${topicTag(item.topic)}</div>
      <h2>${link(escape(item.title), item.href, '', true, 'tuned-title')}</h2>
      ${item.excerpt && item.excerpt !== item.title ? `<p class="tuned-excerpt">${escape(item.excerpt)}</p>` : ''}
      ${item.reason ? `<p class="reason">${escape(item.reason)}</p>` : ''}
      <div class="tuned-source">${escape(publisher)}${item.multi ? ` · ${plural(item.sourceCount, 'reference')}` : ''}${decision ? ` · ${escape(decision === 'Passed' ? 'Covered' : decision)}` : ''}</div>
      <div class="tuned-actions">${item.coverageHref ? link('Story background', item.coverageHref, 'subtle-link', true) : ''}
      ${storyBookmark(item)}
      ${cardReaction(decision, dial.ratings[item.id], item.id)}</div>
    </div>`;

}

function storyBookmark(item) {
  if (!item.multi) return item.lead ? bookmark(item.lead) : '';
  const label = item.saved ? 'Remove saved story' : 'Save story';
  return `<button class="icon-button" data-action="save-story" data-id="${item.id}" aria-pressed="${Boolean(item.saved)}" aria-label="${label}" title="${label}">${glyph('bookmark')}</button>`;
}

function lineupRow(item, index) {
  const opened = dial.opened.has(String(item.id));
  const decision = decisions[dial.key]?.[item.id];
  return `<article class="lineup-row" data-lineup="${index}">
    <span class="lineup-number" aria-hidden="true">${channelNumber(index)}</span>
    <div class="lineup-story"><div class="lineup-meta">${topicTag(item.topic)}<span class="meta-sep">/</span><span>${escape(item.lead?.publisher || item.credit)}</span>${decision || opened ? `<span class="opened">${escape(decision === 'Passed' ? 'Covered' : decision || 'Opened')}</span>` : ''}</div>
      <h3>${link(escape(item.title), item.href, '', true, `lineup-${item.id}`)}</h3>
      ${!dial.personal && item.excerpt && item.excerpt !== item.title ? `<p class="brief-excerpt">${escape(item.excerpt)}</p>` : ''}
      ${item.reason ? `<p class="reason">${escape(item.reason)}</p>` : ''}
    </div>
    <div class="lineup-actions">${item.coverageHref ? link(glyph('layers') + ' ' + plural(item.sourceCount, 'reference'), item.coverageHref, 'source-count', true) : ''}
      ${storyBookmark(item)}
      ${cardReaction(decision, dial.ratings[item.id], item.id)}
    </div>
  </article>`;
}

function dateBar(data, day) {
  const dates = Array.from(new Set([data.today, ...data.dates, day])).sort().reverse();
  return `<div class="edition-controls"><label class="date-select">${glyph('calendar')}
    <span>${escape(formatDate(day, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>${glyph('downChevron')}
    <select id="edition-select" aria-label="Browse editions">${dates.map((value) => `<option value="${value}"${value === day ? ' selected' : ''}>${shortDate(value)}</option>`).join('')}</select></label>
    ${pilot ? '' : `<details class="options-menu"><summary aria-label="Edition options" title="Edition options">•••</summary>
      <div class="menu-panel"><button type="button" data-action="refresh" class="quiet-button">${glyph('refresh')} Refresh feeds</button></div>
    </details>`}</div>`;
}

function featureSection(feature, day) {
  if (!feature) return '';
  remember(feature);
  const href = articlePath(feature, { date: day, view: 'feature' });
  const art = Object.hasOwn(printForTopic, feature.topic) ? printForTopic[feature.topic] : 'stage';
  return `<section class="paper-feature" aria-labelledby="feature-title">
    <div class="feature-art cover-art cover-${art}" aria-hidden="true"></div>
    <div class="feature-copy"><div class="eyebrow">Optional long read</div>
      <h2 id="feature-title">${link(escape(feature.title), href, '', true)}</h2>
      ${feature.reason ? `<p>${escape(feature.reason)}</p>` : ''}
      <div class="feature-meta">${escape([feature.author || feature.byline, feature.publisher, feature.minutes && `${feature.minutes} min read`].filter(Boolean).join(' · '))}</div>
      <div class="tuned-actions">${link('Read the feature ' + glyph('next'), href, 'action-button', true)}${bookmark(feature)}</div>
    </div></section>`;
}

function threadRow(thread) {
  const latest = thread.latest;
  if (!latest) return '';
  const href = locationFor({ date: latest.day, story: latest.story_id });
  return `<article class="thread-row"><div class="eyebrow">${escape(shortDate(latest.day))}${thread.unread ? ' · New development' : ''}</div>
    <h3>${link(escape(latest.title), href, '', true)}</h3>
    <p>${escape([thread.title !== latest.title ? thread.title : '', latest.publisher].filter(Boolean).join(' · '))}</p>
  </article>`;
}

async function loadEditionUpdates(container, day) {
  try {
    const following = await api('following', undefined, AbortSignal.timeout(8000));
    if (!container.isConnected) return;
    const updates = following.threads.filter(thread => thread.unread && thread.latest?.day <= day);
    if (updates.length) container.insertAdjacentHTML('beforeend', `<section class="updates-panel"><div class="lineup-heading"><h2>Since you last read</h2>${link('Following ' + glyph('next'), locationFor({ page: 'following' }), 'subtle-link')}</div>${updates.map(threadRow).join('')}</section>`);
  } catch {
    // The briefing remains readable when the optional following service is slow.
  }
}

function editionPage(data, params) {
  const { edition } = data;
  const day = edition?.day || params.date || data.today;
  const personal = params.view === 'for-you';
  const title = personal ? 'For <em>you.</em>' : 'The Daily <em>Dial.</em>';
  const items = edition ? editionItems(edition, personal) : [];
  for (const item of items) if (item.lead) remember(item.lead);
  const key = editionKey(day, personal);
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  const ratings = edition?.ratings?.[key] || {};
  dial = { key, day, personal, opened, items, ratings, selected: 0 };
  const remaining = items.filter(item => personal
    ? !opened.has(String(item.id)) && !decisions[key]?.[item.id]
    : !decisions[key]?.[item.id] || !Object.hasOwn(ratings, item.id));
  const handled = items.length - remaining.length;
  const header = `<header class="issue-header paper-header"><div><div class="kicker"><span class="signal-bars" aria-hidden="true"></span>${pilot ? 'Sample edition' : personal ? 'Personal edition' : 'Morning edition'}</div><h1>${title}</h1></div>
    <div class="issue-tools">${dateBar(data, day)}<span>${items.length && handled === items.length ? 'You’re caught up · ' : ''}${plural(items.length, 'story', 'stories')}${!personal && edition?.feature ? ' · optional long read' : ''}</span>
    ${items.length ? `<span>${items.length - handled} remaining</span>` : ''}
    ${handled && handled < items.length ? link(personal ? 'Resume For You' : 'Continue briefing', remaining[0].href, 'action-button', true) : ''}</div></header><div class="edition-progress" id="edition-progress" role="status" hidden></div>`;
  if (!edition) return header + empty('Off the air', day === data.today ? 'Refresh your feeds to publish today’s edition.' : 'Choose another date to browse a published edition.',
    day === data.today ? '<button type="button" class="primary" data-action="refresh">Refresh feeds</button>' : '');
  const after = personal ? '' : `<div class="paper-after">${featureSection(edition.feature, day)}</div>`;
  if (!items.length && !personal && edition.feature) return header + empty('A quiet morning', 'Today’s feature is ready below.') + after;
  if (!items.length) return header + empty(personal ? 'Find your frequency' : 'No stories in this edition', personal ? 'Follow topics or sources to shape your next personal edition.' : 'Choose another edition from the date menu.',
    personal ? link('Explore sources', locationFor({ page: 'sources' }), 'primary') : '') + after;
  const finished = handled === items.length;
  const briefs = personal ? items.slice(1, 5) : items.slice(1);
  const extra = personal ? items.slice(5) : [];
  const morningFinished = extra.length && items.slice(0, 5).every(item => !remaining.includes(item));
  return header + `<div class="paper-grid${briefs.length ? '' : ' single-lead'}">
    <section class="paper-lead receiver" aria-label="Featured story"><div id="tuned-story" class="tuned-story" >${tunedStory()}</div></section>
    ${briefs.length ? `<section class="paper-briefs lineup" aria-label="Other stories"><header class="lineup-heading"><h2>${personal ? 'Morning picks' : 'The briefing'}</h2><small class="headline-keys">← → to browse · Enter to read</small></header>
      <details class="briefing-tools"><summary>Browse headlines</summary><label>Jump to a story <select id="reader-jump"><option value="">Choose a headline</option>${items.map(item => `<option value="${escape(item.href)}">${escape(item.title)}</option>`).join('')}</select></label></details>
      ${briefs.map((item, i) => lineupRow(item, i + 1)).join('')}</section>` : ''}</div>
    ${extra.length ? `<section class="paper-briefs lineup" aria-label="More for you"><header class="lineup-heading"><h2>More for you</h2><span>${morningFinished ? 'Morning picks finished · ' : ''}${extra.length} more today</span></header>
      ${extra.map((item, i) => lineupRow(item, i + 5)).join('')}</section>` : ''}
    <section class="paper-end" aria-label="Edition progress"><div><strong>${finished ? 'You’re caught up for ' + formatDate(day, { weekday: 'long' }) + '.' : personal ? 'End of your picks' : 'End of the briefing'}</strong><span>${handled} of ${items.length} covered</span></div>
    ${!finished ? link('Continue briefing ' + glyph('next'), remaining[0].href, 'action-button', true) : ''}
    ${finished && !personal ? link('Get my picks', locationFor({ page: 'picks', date: day }), 'primary', true) : ''}
    ${personal ? link('Edit your interests', locationFor({ page: 'sources' }), 'subtle-link') : ''}</section>${after}`;
}

// Keep a requested batch stable while the reader opens articles or goes back.
const pickBatches = new Map();
function previousPickBatch(day) {
  if (pickBatches.has(day)) return pickBatches.get(day);
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey('openband.picks.' + day)));
    if (Array.isArray(saved?.recommendations) && Array.isArray(saved?.served) && saved.rated) {
      pickBatches.set(day, saved);
      return saved;
    }
  } catch { /* An unavailable session store still permits in-tab batches. */ }
}
function storePickBatch(day, batch) {
  pickBatches.set(day, batch);
  try { sessionStorage.setItem(storageKey('openband.picks.' + day), JSON.stringify(batch)); } catch { /* Use memory. */ }
}

async function loadPickBatch(day, signal, more = false) {
  const previous = previousPickBatch(day);
  if (previous && !more) return previous;
  const served = previous?.served || [];
  const query = new URLSearchParams({ date: day });
  if (served.length) query.set('exclude', served.join(','));
  const { recommendations } = await api('recommendations?' + query, undefined, signal);
  const batch = { served: [...new Set([...served, ...recommendations.map(item => item.id)])], recommendations,
    rated: { ...previous?.rated, ...Object.fromEntries(recommendations.filter(item => item.rated).map(item => [item.id, item.rating])) } };
  storePickBatch(day, batch);
  return batch;
}

function picksPage(day, batch) {
  const remaining = batch.recommendations.filter(article => !Object.hasOwn(batch.rated, article.id)).length;
  return `<section class="management-page next-picks">${backLink(locationFor({ date: day }), 'Back to the edition')}
    <header class="management-header"><h1>Your next <em>stories.</em></h1>
    <p>${batch.recommendations.length ? plural(batch.recommendations.length, 'pick') + ' for ' + shortDate(day) : 'You’ve reached the end of the available picks for this edition.'}</p></header>
    <div class="saved-list">${batch.recommendations.map(article => {
      remember(article);
      const rated = batch.rated[article.id];
      return `<article class="pick-row saved-row"><div><div class="lineup-meta">${topicTag(article.topic)}<span>${escape(article.publisher)}</span></div>
        <h2>${link(escape(article.title), articlePath(article, { page: 'picks', date: day }), '', true)}</h2>
        ${article.excerpt ? `<p class="brief-excerpt">${escape(article.excerpt)}</p>` : ''}
        <p class="pick-reason">${escape(article.reason)}</p>
        ${rated !== undefined ? `<small>Rated · ${rated === 1 ? 'Like' : rated === -1 ? 'Dislike' : 'Neutral'}</small>` : ''}</div>
        <div class="lineup-actions">${bookmark(article)}<details class="skip-story"><summary class="quiet-button">${rated === undefined ? 'Rate' : 'Edit rating'}</summary>
        ${storyReaction('How was this pick?', 'Read', '', article.id, rated)}</details></div></article>`;
    }).join('')}</div><div class="tuned-actions">
    ${batch.recommendations.length === 3 && !remaining && batch.served.length < 90 ? '<button type="button" class="action-button" data-action="more-picks">Get another set</button>' : ''}
    ${remaining ? `<span class="quiet">${plural(remaining, 'pick')} left to rate</span>` : batch.recommendations.length && batch.recommendations.length < 3 ? '<span class="quiet">All available picks covered.</span>' : ''}
    ${link('Tune my interests', locationFor({ page: 'sources' }), 'subtle-link')}</div></section>`;
}

function followingPage(data) {
  for (const item of data.resume) remember(item);
  return `<div class="management-page following-page"><header class="management-header">
    <div class="kicker">${glyph('wave')} Your reading</div><h1>Following<em>.</em></h1></header>
    <section class="updates-panel"><h2>Stories you follow</h2>${data.threads.length ? data.threads.map(threadRow).join('') : empty('Follow a developing story', 'Choose “Follow story” on a story page to keep up with new developments.', link('Browse the edition', locationFor({}), 'action-button'))}</section>
    ${data.resume.length ? `<section class="updates-panel"><h2>Continue reading</h2>${data.resume.map(item => `<article class="thread-row"><div class="eyebrow">${escape(item.publisher)} · ${Math.round(item.position * 100)}% read</div>
      <h3>${link(escape(item.title), articlePath(item, { page: 'following' }), '', true)}</h3></article>`).join('')}</section>` : ''}
  </div>`;
}

function readerActions(article) {
  const lookup = archiveStates.get(article.id);
  const archive = article.snapshot && lookup?.status !== 'found'
    ? { status: 'found', url: article.snapshot, provider: article.archive_provider }
    : lookup ?? { status: 'idle' };
  let options = '';
  let status = '';
  if (archive.status === 'found') {
    options = external('Read archived copy', archive.url, 'action-button');
    if (archive.provider) status = `Snapshot from ${escape(archive.provider)}.`;
  } else if (article.paywalled) {
    if (archive.status === 'pending') {
      options = '<button class="action-button" type="button" disabled>Looking for a copy…</button>';
    } else if (archive.status === 'miss') {
      if (!archive.fromReader) status = 'The archive services found no public snapshot.';
    } else {
      options = `<button class="action-button" type="button" data-action="archive" data-id="${article.id}">${glyph('archive')} ${archive.status === 'idle' ? 'Find archived copy' : 'Retry archive lookup'}</button>`;
      if (archive.status === 'timeout' && !archive.fromReader) status = 'The archive lookup timed out.';
      if (archive.status === 'unavailable' && !archive.fromReader) status = 'An archive service could not confirm availability.';
    }
  }
  return `<div class="reader-links">${options}</div><div class="archive-status" role="status">${status}</div>`;
}

function readerExcerpt(article) {
  return article.excerpt ? `<p class="reader-excerpt">${escape(article.excerpt)}</p>` : '';
}

function readerContent(article, result) {
  if (article.full_text) {
    return { label: article.reader_label || `Full text from ${article.publisher}’s feed`, body: `<div class="article-body">${article.body}</div>` };
  }
  if (result?.status === 'ready' && typeof result.html === 'string' && result.html.trim()) {
    const labels = { publisher: 'Article from the publisher', archive: 'Article from an archived copy', feed: 'Article from the feed' };
    if (Object.hasOwn(labels, result.source)) {
      return { label: labels[result.source], body: `<div class="article-body">${result.html}</div>` };
    }
  }
  const fallbacks = {
    archive_miss: 'Full text is unavailable. The archive services found no public snapshot.',
    archive_timeout: 'Full text is unavailable. The archive lookup timed out.',
    archive_unavailable: 'Full text is unavailable. The archive service could not confirm a snapshot.',
  };
  let label = article.excerpt ? 'Excerpt' : 'Read the article at its source.';
  if (!result) label = 'Loading the full article…';
  else if (result.status === 'pending') label = 'The full article is still being prepared.';
  else if (Object.hasOwn(fallbacks, result.reason)) label = fallbacks[result.reason];
  const sourceLink = result && result.status !== 'pending'
    ? external(article.resolved ? `Read at ${escape(article.publisher)}` : 'Read at source', article.url, 'continue-link') : '';
  if (article.preview && !result) label = `Preview from ${article.publisher}`;
  const body = article.preview ? `<div class="article-body">${article.body}</div>` : readerExcerpt(article);
  return { label, sourceLink, body };
}

function readerBlock(article) {
  remember(article);
  const content = readerContent(article);
  return `<div class="reader-block" data-reader="${article.id}">
    <div class="reader-view">
      <p class="reader-state${article.full_text && (!article.reader_label || pilot) ? ' sr-only' : ''}" data-reader-status role="status">${escape(content.label)}</p>
      <div data-reader-content${article.full_text || article.preview ? '' : ' aria-busy="true"'}>${content.body}</div>
    </div>
    ${article.preview && article.resolved ? `<button class="action-button" data-action="continue-reader" data-id="${article.id}">Continue reading in Openband</button>` : ''}
    <div data-reading-options>${readerActions(article)}</div>
  </div>`;
}

// Only quote an explicit first-person account from the displayed review.
function showPerspective(article, content) {
  if (!content || !/\b(review|hands.on|tested|impressions)\b/i.test(article.title)) return;
  content.parentElement.querySelector('.review-perspective')?.remove();
  const body = content.querySelector('.article-body');
  if (!body) return;
  const observations = /\b(?:I|we) (?:noticed|found|tested|tried|used|preferred|measured|spent|wore|played)\b/i;
  const sentences = [...body.querySelectorAll('p')].filter(p => !p.closest('blockquote'))
    .flatMap(p => p.textContent.trim().match(/[^.!?]+[.!?](?=\s|$)/g) || []);
  const quote = sentences.map(s => s.trim()).find(s => observations.test(s) &&
    !/["“”]/.test(s) && s.length >= 35 && s.split(/\s+/).length <= 25);
  if (!quote) return;
  const aside = document.createElement('aside');
  aside.className = 'review-perspective';
  aside.innerHTML = `<span class="eyebrow">From the review</span><blockquote>${escape(quote)}</blockquote>${external(escape(article.publisher), article.url)}`;
  const discussion = [...body.querySelectorAll('a[href]')].find(a =>
    /^(?:comments|discussion|join the discussion)$/i.test(a.textContent.trim()) && a.href !== article.url);
  if (discussion) aside.insertAdjacentHTML('beforeend', ' · ' + external('Discussion', discussion.href));
  content.before(aside);
}

function storyIntro(story) {
  if (!story.excerpt) return '';
  return `<p class="reading-dek">${escape(story.excerpt)}</p>${story.credit ? `<p class="publisher-credit">Excerpt from ${escape(story.credit)}</p>` : ''}`;
}

function readerLayout(content, edition, params) {
  if (!edition) return content;
  const personal = params.view === 'for-you';
  const currentId = Number(personal ? params.article : params.story);
  const items = editionItems(edition, personal);
  if (!items.some(item => item.id === currentId)) return content;
  const label = personal ? 'For you' : 'Edition lineup';
  return `<div class="reader-layout"><nav class="reader-lineup" aria-label="${label}">
    <div class="rail-heading"><span class="kicker">${glyph('wave')}${label}</span><time datetime="${escape(edition.day)}">${escape(formatDate(edition.day, { month: 'short', day: 'numeric' }))}</time></div>
    <ol>${items.map((item, index) => `<li><a href="${escape(item.href)}" data-nav data-detail${item.id === currentId ? ' aria-current="true"' : ''}>
      <span class="rail-number">${channelNumber(index)}</span><span><small>${escape(item.lead?.publisher || item.credit)}</small>${escape(item.title)}</span>
    </a></li>`).join('')}</ol>
    <label class="mobile-lineup"><span>${label}</span><select id="reader-jump" aria-label="Choose a headline">${items.map((item, index) =>
      `<option value="${escape(item.href)}"${item.id === currentId ? ' selected' : ''}>${channelNumber(index)} · ${escape(item.title)}</option>`).join('')}</select></label>
  </nav>${content}</div>`;
}

function coverageTitle(article) {
  const generic = /^(what does .+ report|what happened|what is the background)\?$/i;
  return article.question && !generic.test(article.question) ? article.question : article.title;
}

function editionBack(day) {
  return day ? 'Back to ' + formatDate(day, {month:'short', day:'numeric'}) + ' edition' : 'Back to today';
}

function dossierSource(article, story, day, index) {
  const href = articlePath(article, { date: day, story: story.id });
  const question = coverageTitle(article);
  const meta = [article.author || article.byline, article.publisher].filter(Boolean);
  if (/^\d{4}-\d\d-\d\d/.test(article.published || '')) meta.push(shortDate(article.published.slice(0, 10)));
  return `<a class="source-question" href="${escape(href)}" data-nav data-detail id="coverage-${story.id}-${article.id}">
    <span class="eyebrow">${escape((article.is_background ? 'Earlier · ' : '') + (article.role || (index === 0 ? 'Lead reporting' : 'Coverage')))}</span>
    <h3>${escape(question)} ${glyph('next')}</h3>
    ${article.contribution && article.contribution !== story.excerpt && article.contribution !== question ? `<p>${escape(article.contribution)}</p>` : ''}
    ${question !== article.title ? `<span class="source-title">${escape(article.title)}</span>` : ''}
    <span class="publisher-name">${escape(meta.join(' · '))}</span></a>`;
}

function evidenceLink(source) {
  const guide = offline?.guide || '/pilot-dart-field-guide.pdf';
  const localGuide = pilot && source.url?.split('#')[0] === guide;
  const url = localGuide ? new URL(source.url, location.href) : httpURL(source.url);
  if (!url || (!localGuide && !/\.pdf$/i.test(url.pathname))) return '';
  const page = Number(source.page);
  if (Number.isInteger(page) && page > 0) url.hash = 'page=' + page;
  return `<a class="source-question" aria-label="${escape(source.title)}" href="${escape(url.href)}"><span class="eyebrow">${localGuide ? 'Field guide' : 'Primary document'}</span>
    <h3>${escape(source.title)} ${glyph('book')}</h3><span class="publisher-name">${escape([source.publisher, page > 0 ? `Page ${page}` : 'PDF'].filter(Boolean).join(' · '))}</span></a>`;
}

function storyPage(story, edition, thread) {
  const route = locationFor({ date: edition.day });
  const first = story.coverage[0];
  const history = thread?.developments || [];
  const additional = story.coverage.slice(1).map((article, i) => dossierSource(article, story, edition.day, i + 1));
  const value = decisions[editionKey(edition.day, false)]?.[story.id];
  return `<article class="reading-page dossier">
    ${backLink(route, editionBack(edition.day))}
    <header class="reading-header dossier-header">
      <div class="eyebrow">${escape(story.topic)}<span class="middle-dot">·</span>${shortDate(edition.day)}</div>
      <h1>${escape(story.title)}</h1>${storyIntro(story)}
      <div class="tuned-actions">${first ? link('Read the lead reporting ' + glyph('book'), articlePath(first, { date: edition.day, story: story.id }), 'primary', true, 'read-reporting') : ''}
      ${thread ? `<button type="button" class="action-button" data-action="follow-thread" data-thread="${thread.id}" data-story="${story.id}" aria-pressed="${Boolean(thread.following)}">${glyph('wave')} <span>${thread.following ? 'Following story' : 'Follow story'}</span></button>` : ''}
      </div></header>
    <div class="dossier-grid"><section class="dossier-sources"><h2>Inside the story</h2>
      ${additional.slice(0, 2).join('')}
      ${additional.length > 2 ? `<details class="more-sources"><summary>Show ${plural(additional.length - 2, 'more source')}</summary>${additional.slice(2).join('')}</details>` : ''}
      ${(story.evidence || []).map(evidenceLink).join('')}</section>
      ${history.length > 1 ? `<aside class="story-history"><h2>Story so far</h2><ol>${history.map(dev => `<li><time datetime="${escape(dev.day)}">${escape(shortDate(dev.day))}</time>
        ${dev.story_id === story.id ? `<strong>${escape(dev.title)}</strong>` : link(escape(dev.title), locationFor({ date: dev.day, story: dev.story_id }), '', true)}
        ${dev.publisher ? `<small>${escape(dev.publisher)}</small>` : ''}</li>`).join('')}</ol></aside>` : ''}</div>
    <div class="edition-decisions">${value ? cardReaction(value, edition.ratings?.[editionKey(edition.day, false)]?.[story.id], story.id) : storyReaction('Rate to finish this story', 'Read')}</div>
  </article>`;
}

const readingSizes = { compact: 'Compact', standard: 'Standard', large: 'Large' };
let readingSize = 'standard';
try {
  const saved = localStorage.getItem(storageKey('daymark.reader.size'));
  if (Object.hasOwn(readingSizes, saved)) readingSize = saved;
} catch { /* Reading preferences still work for this visit. */ }

function typeControl() {
  return `<details class="options-menu type-control"><summary aria-label="Reading text size" title="Reading text size">Aa</summary>
    <fieldset class="menu-panel"><legend class="sr-only">Reading text size</legend>
      ${Object.entries(readingSizes).map(([size, label]) => `<button type="button" data-action="reading-size" data-size="${size}" aria-pressed="${size === readingSize}">${label}</button>`).join('')}
    </fieldset>
  </details>`;
}

function astronomyPicture(article) {
  return httpURL(article.url)?.hostname === 'science.nasa.gov' && /^APOD:/i.test(article.title);
}

function arrangeAstronomyPicture(body) {
  if (!body) return;
  const figure = body.querySelector('figure:has(img)');
  const explanation = Array.from(body.querySelectorAll('p')).find(p => /^Explanation:\s/i.test(p.textContent.trim()));
  const credits = Array.from(body.querySelectorAll('table')).find(table =>
    Array.from(table.rows).some(row => /^(image )?credit:?$/i.test(row.cells[0]?.textContent.trim())));
  // A changed layout, including a video issue, should retain the complete feed.
  if (!figure || !explanation || !credits ||
      !(figure.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING) ||
      !(explanation.compareDocumentPosition(credits) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
  const range = document.createRange();
  range.setStartBefore(figure);
  range.setEndAfter(credits);
  body.replaceChildren(range.extractContents());
  body.classList.add('photo-essay');
  const photo = body.querySelector('figure img');
  const original = photo.closest('a');
  if (original && httpURL(original.href)) {
    const caption = document.createElement('figcaption');
    const full = original.cloneNode(false);
    full.textContent = 'View full-size image';
    caption.append(full);
    photo.closest('figure').append(caption);
    photo.addEventListener('error', () => {
      if (photo.src !== original.href) photo.src = original.href;
    }, { once: true });
    if (photo.complete && !photo.naturalWidth && photo.src !== original.href) photo.src = original.href;
  }
}

function articlePage(article, params, edition) {
  const index = edition?.stories.findIndex((item) => item.id === Number(params.story)) ?? -1;
  const story = edition?.stories[index];
  const personal = params.view === 'for-you';
  const recommendations = edition?.recommendations ?? [];
  const position = personal ? recommendations.findIndex(item => item.id === article.id) : index;
  const total = personal ? recommendations.length : (edition?.stories.length ?? 0);
  const list = position >= 0 ? editionItems(edition, personal) : [];
  const ratings = edition?.ratings?.[editionKey(edition.day, personal)] || {};
  const log = edition?.decisions?.[editionKey(edition.day, personal)] || {};
  const remaining = [...list.slice(position + 1), ...list.slice(0, position)];
  const opened = personal ? new Set(readingLog[editionKey(params.date, true)] || []) : null;
  const next = remaining.find(item => personal
    ? !opened.has(String(item.id)) && !log[item.id]
    : !log[item.id] || !Object.hasOwn(ratings, item.id));
  const nextHref = next?.href || locationFor({ date: params.date, view: personal ? 'for-you' : '' });
  const series = astronomyPicture(article);
  const published = new Date(article.published);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(article.published) ? shortDate(article.published)
    : article.published && !Number.isNaN(published.getTime())
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(published) : '';
  const coverage = params.story && params.view !== 'front-page';
  const target = coverage ? locationFor({ date: params.date, story: params.story })
    : params.page === 'picks' ? locationFor({ page: 'picks', date: params.date })
    : ['following', 'saved'].includes(params.page) ? locationFor({ page: params.page })
    : locationFor({ date: params.date, view: params.view === 'for-you' ? params.view : '' });
  const back = coverage ? 'Back to the story' : params.page === 'picks' ? 'Back to your picks' : params.page === 'following' ? 'Back to Following' : params.page === 'saved' ? 'Back to saved' : editionBack(params.date);
  return `<div class="reading-page" data-size="${readingSize}"${series ? ' data-astronomy' : ''}>
    <div class="reader-location">${backLink(target, personal ? ('Back to For You' + (params.date ? ' · ' + shortDate(params.date) : '')) : back)}
      ${position >= 0 ? `<span>${personal ? 'For you' : 'Daily dial'} · ${position + 1} of ${total}</span>` : ''}</div>
    <header class="reading-header">
      <div class="eyebrow">${series ? 'Astronomy Picture of the Day' : escape(article.topic)}</div>
      <h1>${escape(series ? article.title.replace(/^APOD:\s*(?:\d{4} [A-Za-z]+ \d{1,2} [–—-]\s*)?/i, '') : article.title)}</h1>
      <div class="reader-byline">
        ${article.author || article.byline ? `<span>${escape(article.author || article.byline)}</span>` : ''}
        ${pilot && article.byline === 'Openband science desk' ? ' · Based on ' : ''}${external(escape(article.publisher), article.url, 'publisher-link') || escape(article.publisher)}
        ${date ? `<time datetime="${escape(article.published)}">${escape(date)}</time>` : ''}${bookmark(article)}${typeControl()}
      </div>
    </header>
    ${story && params.view === 'front-page' && (story.thread_id || story.coverage.length > 1) ? link('Story background and references ' + glyph('layers'), locationFor({ date: params.date, story: story.id }), 'subtle-link', true) : ''}
    ${readerBlock(article)}
    ${position >= 0 ? `<nav class="next-story" aria-label="Continue the edition">
      ${storyReaction(next ? 'Rate this story and continue' : 'Rate this story to finish the edition', 'Read', nextHref, '', ratings[list[position].id])}
      ${next ? `<small>Up next · ${escape(next.title)}</small>` : ''}
    </nav>` : params.page === 'picks' ? storyReaction('Rate this story to return to your picks', 'Read', '', article.id, previousPickBatch(params.date)?.rated[article.id]) : ''}
    ${story?.coverage.length > 1 ? `<aside class="related-coverage" aria-label="Compare sources">
      <h2>Keep exploring this story</h2>
      <ul>${story.coverage.filter((candidate) => candidate.id !== article.id).map((candidate) => `<li>
        <span class="eyebrow">${escape(candidate.publisher)}</span>
        ${link(escape(coverageTitle(candidate)), articlePath(candidate, { date: params.date, story: params.story }), '', true, `related-${candidate.id}`)}
      </li>`).join('')}</ul>
    </aside>` : ''}
    ${position < 0 && params.page !== 'picks' ? `<section class="article-feedback"><h2>More stories like this?</h2><div class="reader-feedback" data-controls>${feedbackButtons(article)}</div></section>` : ''}
    ${article.shopping_deal ? '<button class="quiet-button" data-action="fewer-deals">Fewer deals</button>' : ''}
  </div>`;
}

function savedPage(items) {
  return `<div class="management-page"><header class="management-header"><div class="kicker">${glyph('bookmark')} Saved</div><h1>Your <em>collection.</em></h1><p>${plural(items.length, 'saved item')}</p></header>
    ${items.length ? `<div class="saved-list">${items.map((article) => {
      if (article.kind === 'story') return `<article class="saved-row"><div class="lineup-story">${topicTag(article.topic)}<h2>${link(escape(article.title), locationFor({ date: article.day, story: article.id }), '', true)}</h2></div>${storyBookmark({ ...article, multi: true, saved: true })}</article>`;
      remember(article);
      return `<article class="saved-row"><div><div class="lineup-meta">${topicTag(article.topic)}<span>/</span>${escape(article.publisher)}</div><h2>${link(escape(article.title), articlePath(article, { page: 'saved' }), '', true, `saved-${article.id}`)}</h2></div>${bookmark(article)}</article>`;
    }).join('')}</div>` : empty('Keep a good find', 'Bookmark a story or an individual article to find it here.', link('Browse the edition', locationFor({}), 'primary'))}</div>`;
}

function sourcesPage(settings) {
  const { feeds, topics, following, paywalls } = settings;
  return `<div class="management-page">
    <header class="management-header"><div class="kicker">${glyph('sliders')} Sources &amp; interests</div><h1>Signal <em>room.</em></h1><p>Choose the feeds and topics that shape your personal edition.</p></header>
    <section class="preferences-section" aria-labelledby="follow-topics">
      <label class="switch-label"><input type="checkbox" id="fewer-deals"${settings.fewer_deals ? ' checked' : ''}> Fewer shopping deals in For You</label>
      <h2 id="follow-topics">Follow topics</h2>
      <div class="topic-list">${topics.map((topic) => `<button class="topic-chip" type="button" aria-pressed="${following.includes(topic)}" data-action="topic" data-topic="${escape(topic)}">${escape(topic)}</button>`).join('')}</div>
    </section>
    <section class="preferences-section" aria-labelledby="feed-heading">
      <h2 id="feed-heading">Feed directory <span class="lineup-total">${feeds.length}</span></h2>
      <form id="add-feed" class="settings-form">
        <label class="grow">RSS or Atom URL<input name="url" type="url" placeholder="https://publisher.com/feed" required></label>
        <label>Topic<select name="topic">${topics.map((topic) => `<option>${escape(topic)}</option>`).join('')}</select></label>
        <button class="primary" type="submit">Add feed</button>
      </form>
      <div class="feeds-list">${feeds.map((feed) => `<div class="feed-row">
        <div class="feed-name"><strong>${escape(feed.name)}</strong><span>${escape(feed.topic)}<span class="middle-dot">·</span>${escape(httpURL(feed.url)?.hostname ?? 'Invalid feed URL')}</span>
        ${feed.last_error ? `<small class="feed-error">${escape(feed.last_error)}</small>` : ''}</div>
        <label class="switch-label"><input type="checkbox" data-feed="${feed.id}" data-field="following" aria-label="Prefer ${escape(feed.name)} in For You"${feed.following ? ' checked' : ''}> Prefer in For You</label>
        <label class="switch-label"><input type="checkbox" data-feed="${feed.id}" data-field="enabled" aria-label="Use ${escape(feed.name)} in editions"${feed.enabled ? ' checked' : ''}> Use in editions</label>
      </div>`).join('')}</div>
    </section>
    <section class="preferences-section" aria-labelledby="archive-publishers">
      <h2 id="archive-publishers">Archive lookup publishers</h2>
      <p class="quiet">Check for public snapshots when opening articles on these domains.</p>
      <form id="add-paywall" class="settings-form">
        <label class="grow">Publisher domain<input name="domain" placeholder="example.com" required></label>
        <button class="primary" type="submit">Add domain</button>
      </form>
      <ul class="domain-list">${paywalls.map((domain) => `<li>${escape(domain)}<button type="button" data-action="remove-domain" data-domain="${escape(domain)}" aria-label="Remove ${escape(domain)}">×</button></li>`).join('')}</ul>
    </section>
  </div>`;
}

function pendingArticle(article, params, status) {
  const story = params.story && params.view !== 'front-page';
  const back = story ? { date: params.date, story: params.story } : { page: params.page, date: params.date, view: params.view === 'for-you' ? params.view : '' };
  const label = story ? 'Back to the story' : params.page === 'picks' ? 'Back to your picks' : params.page ? 'Back to Library' : params.view === 'for-you' ? 'Back to For You' : editionBack(params.date);
  return `<article class="reading-page">${backLink(locationFor(back), label)}<header class="reading-header"><p class="eyebrow">${escape(article.publisher)}</p><h1>${escape(article.title)}</h1></header>${readerExcerpt(article)}${status}</article>`;
}

function cachedSources(message, retry) {
  return `<div class="settings-status" role="status">${message} ${retry ? '<button class="action-button" data-action="retry-page">Retry settings</button>' : ''}</div><fieldset class="cached-settings" disabled><legend class="sr-only">Last loaded settings</legend>${sourcesPage(lastPreferences)}</fieldset>`;
}

function pageStatus(title, content) {
  return `<div class="management-page"><header class="management-header"><h1>${escape(title)}</h1></header>${content}</div>`;
}

async function render(options = {}) {
  if (!session) return;
  window.OpenbandReading?.leave();
  const token = ++renderToken;
  pageRequest?.abort();
  readerRequest?.abort();
  dial = null;
  const signedOut = session.enabled && !session.authenticated;
  footerSources.hidden = signedOut;
  if (signedOut) {
    navigation.innerHTML = '';
    document.querySelector('#header-utility').replaceChildren();
    main.innerHTML = signInPage(options.signInMessage);
    document.title = 'Sign in · Openband';
    if (options.focus) main.focus({ preventScroll: true });
    if (options.focus || options.restore) window.scrollTo(0, 0);
    return;
  }
  if (pageParams().page === 'sign-in') history.replaceState(history.state, '', '/app');
  const params = pageParams();
  navBar(params);
  const articleId = /^\d+$/.test(params.article) ? params.article : '';
  const route = articleId ? 'article' : params.page || (params.story ? 'story' : 'edition');
  const pageNames = { picks: 'Your next stories', following: 'Followed stories', article: 'Article', edition: 'Edition', saved: 'Saved', sources: 'Sources & interests', story: 'Story' };
  const title = Object.hasOwn(pageNames, route) ? pageNames[route] : pageNames.edition;
  const knownArticle = articles.get(Number(articleId));
  const savedSettings = route === 'sources' && lastPreferences;
  if (options.focus || options.restore || !main.querySelector('h1') || savedSettings) {
    const loading = route === 'sources'
      ? '<p class="quiet page-loading" role="status">Loading your feeds and interests…</p>'
      : '<p class="quiet page-loading" role="status">Loading…</p>';
    main.innerHTML = knownArticle ? pendingArticle(knownArticle, params, loading) : savedSettings ? cachedSources('Checking for updated settings…', false) : pageStatus(title, loading);
    document.title = `${title} · Openband`;
    if (options.focus) main.focus({ preventScroll: true });
  }

  const controller = new AbortController();
  pageRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const slowSettings = route === 'sources' && !savedSettings ? setTimeout(() => {
    if (token !== renderToken) return;
    main.innerHTML = pageStatus(title, `<p role="status">Your settings are taking longer to load.</p>
      <button class="action-button" data-action="retry-page">Retry settings</button>
      ${link('Back to today', locationFor(), 'subtle-link')}`);
  }, 3000) : undefined;
  const get = (path) => api(path, undefined, controller.signal);
  const issueQuery = new URLSearchParams();
  if (params.date) issueQuery.set('date', params.date);
  if (pilot && params.view === 'for-you') issueQuery.set('personal', '1');
  const editionPath = issueQuery.size ? 'edition?' + issueQuery : 'edition';
  try {
    let html;
    let displayedArticle;
    if (articleId) {
      const [article, issue] = await Promise.all([
        get(`articles/${articleId}`),
        (params.story || params.view === 'for-you') && params.date ? get(editionPath).catch(() => null) : null,
      ]);
      html = readerLayout(articlePage(article, params, issue?.edition), issue?.edition, params);
      displayedArticle = article;
    } else if (params.page === 'picks') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date || '')) throw new Error('Open a dated edition to get your picks.');
      const { edition } = await get(editionPath);
      const finished = edition && [false, true].some(personal => {
        const key = editionKey(edition.day, personal);
        const items = personal ? edition.recommendations : edition.stories;
        return items.length && items.every(item => edition.decisions?.[key]?.[item.id] &&
          Object.hasOwn(edition.ratings?.[key] || {}, item.id));
      });
      if (finished) {
        const batch = await loadPickBatch(params.date, controller.signal);
        html = picksPage(params.date, batch);
      } else {
        html = pageStatus('Finish your edition first', `<p>Rate each story in your briefing or For you to unlock your next picks.</p>
          ${link('Back to the edition', locationFor({ date: params.date }), 'action-button')}`);
      }
    } else if (params.page === 'following') {
      html = libraryTabs('following') + followingPage(await get('following'));
    } else if (params.page === 'saved') {
      html = libraryTabs('saved') + savedPage(await get('saved?stories=1'));
    } else if (params.page === 'sources') {
      const settings = await get('preferences');
      if (token !== renderToken) return;
      lastPreferences = settings;
      if (!pilot) {
        try { sessionStorage.setItem('openband.preferences', JSON.stringify(settings)); } catch { /* Optional storage. */ }
      }
      html = sourcesPage(settings);
    } else {
      const imported = await importDecisions();
      const data = await get(editionPath);
      if (token !== renderToken) return;
      applyEditionDecisions(data.edition, imported);
      const story = params.story && data.edition?.stories.find((item) => item.id === Number(params.story));
      if (story) {
        for (const source of story.coverage) remember(source);
        const thread = story.thread_id ? await get(`threads/${story.thread_id}?through=${encodeURIComponent(data.edition.day)}`).catch(error => {
          if (error.status === 401) throw error;
          return null;
        }) : null;
        if (token !== renderToken) return;
        html = storyPage(story, data.edition, thread);
        if (thread?.following && thread.seen_story_id !== story.id) {
          api(`threads/${thread.id}/seen`, { story_id: story.id }).catch(() => notify('Couldn’t update your story history.'));
        }
      } else if (params.story) {
        html = empty('Story unavailable', 'This story is not part of the selected edition.', link('Back to the edition', locationFor({ date: params.date }), 'primary'));
      } else html = editionPage(data, params);
    }
    if (token !== renderToken) return;
    if (articleId || params.story) recordOpened(params);
    if (!pilot && route === 'edition') {
      try { localStorage.setItem('openband.returning', '1'); } catch { /* Optional storage. */ }
    }
    main.innerHTML = html;
    const updatesContainer = main.querySelector('.paper-after');
    if (updatesContainer && dial) void loadEditionUpdates(updatesContainer, dial.day);
    const heading = main.querySelector('h1');
    if (displayedArticle) {
      const article = displayedArticle;
      const content = main.querySelector('[data-reader-content]');
      if (article.preview && article.resolved && content) {
        const canonical = httpURL(article.url);
        for (const anchor of content.querySelectorAll('a[href]')) {
          const target = httpURL(anchor.href);
          if (canonical && target?.origin === canonical.origin &&
              target.pathname.replace(/\/$/, '') === canonical.pathname.replace(/\/$/, '') &&
              /^(?:read (?:the )?(?:full (?:article|story|review)|more|the rest)|continue reading)[\s…».→]*$/i.test(anchor.textContent.trim())) {
            anchor.remove();
          }
        }
      }
      showPerspective(article, content);
    }
    document.title = heading ? `${heading.textContent} · Openband` : 'Openband';
    arrangeAstronomyPicture(main.querySelector('[data-astronomy] .article-body'));
    for (const image of main.querySelectorAll('figure img')) {
      if (image.closest('.photo-essay')) continue;
      const remove = () => {
        image.closest('figure')?.remove();
      };
      image.addEventListener('error', remove, { once: true });
      if (image.complete && !image.naturalWidth) remove();
    }
    requestAnimationFrame(() => {
      if (token !== renderToken) return;
      const focus = options.restore?.focus ? document.getElementById(options.restore.focus) : null;
      if (focus) focus.focus({ preventScroll: true });
      else if (options.focus && main.querySelector('.reading-page') && heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      } else if (options.focus) main.focus({ preventScroll: true });
      const rail = main.querySelector('.reader-lineup ol');
      const selected = rail?.querySelector('[aria-current]');
      if (selected && rail.clientHeight && selected.getBoundingClientRect().bottom > rail.getBoundingClientRect().bottom) {
        rail.scrollTop += selected.getBoundingClientRect().bottom - rail.getBoundingClientRect().bottom;
      }
      if (options.restore) window.scrollTo(0, options.restore.scroll || 0);
      if (displayedArticle) window.OpenbandReading?.open(displayedArticle, api, { restore: options.restore });
    });
    if (!params.page && !params.article && !params.story) {
      if (refreshPromise) refreshDisplay('Checking feeds…');
      else if (!options.noRefreshCheck) checkRefresh();
    }
    if (displayedArticle && !displayedArticle.full_text && !displayedArticle.preview) loadArticleReader(displayedArticle, token);
  } catch (error) {
    if (token !== renderToken) return;
    const message = controller.signal.aborted ? 'The request took too long.' : error.message;
    if (savedSettings && lastPreferences) {
      main.innerHTML = cachedSources('Showing last loaded settings. Refresh failed.', true);
      return;
    }
    if (route === 'sources') {
      main.innerHTML = pageStatus(title, `<p role="alert">Couldn’t load your feeds and interests. ${escape(message)}</p>
        <button class="action-button" data-action="retry-page">Retry settings</button>
        ${link('Back to today', locationFor(), 'subtle-link')}`);
      return;
    }
    if (knownArticle) {
      main.innerHTML = pendingArticle(knownArticle, params, '<p role="alert">Couldn’t load the full article.</p><button class="action-button" data-action="retry-page">Retry article</button>');
      return;
    }
    main.innerHTML = pageStatus(title, `<div class="empty">
      <h2>Couldn’t load this page</h2>
      <p role="alert">${escape(message)}</p>
      <button class="primary" type="button" data-action="retry-page">Try again</button>
    </div>`);
  } finally {
    clearTimeout(timeout);
    clearTimeout(slowSettings);
    if (pageRequest === controller) pageRequest = null;
    controller.abort();
  }
}

function refreshDisplay(text) {
  const output = document.querySelector('#edition-progress');
  if (!output) return;
  output.textContent = text;
  output.hidden = !text;
  for (const button of main.querySelectorAll('[data-action="refresh"]')) {
    button.disabled = text === 'Checking feeds…';
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadArticleReader(article, token) {
  const controller = new AbortController();
  readerRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const path = `articles/${article.id}/reader`;
  let result;
  try {
    result = await api(path, {}, controller.signal);
    for (let retry = 0; retry < 5 && result?.status === 'pending'; retry++) {
      await pause(1250);
      if (token !== renderToken || controller.signal.aborted) break;
      result = await api(path, {}, controller.signal);
    }
  } catch {
    result = { status: 'excerpt' };
  } finally {
    clearTimeout(timeout);
    if (readerRequest === controller) readerRequest = null;
  }
  if (token !== renderToken) return;

  const view = main.querySelector(`[data-reader="${article.id}"] .reader-view`);
  if (!view) return;
  if (result?.status === 'pending') result = { status: 'excerpt' };
  const content = readerContent(article, result ?? { status: 'excerpt' });
  const status = view.querySelector('[data-reader-status]');
  status.textContent = content.label;
  if (content.sourceLink) status.insertAdjacentHTML('beforeend', ' · ' + content.sourceLink);
  status.classList.toggle('sr-only', result?.status === 'ready' && ['publisher', 'feed'].includes(result.source) && typeof result.html === 'string' && Boolean(result.html.trim()));
  const output = view.querySelector('[data-reader-content]');
  output.innerHTML = content.body;
  if (astronomyPicture(article)) arrangeAstronomyPicture(output.querySelector('.article-body'));
  output.removeAttribute('aria-busy');
  if (result?.status === 'ready') view.parentElement.querySelector('[data-action="continue-reader"]')?.remove();
  showPerspective(article, output);
  window.OpenbandReading?.contentReady(result?.status === 'ready');
  if (httpURL(result?.archive_url)) {
    const existing = archiveStates.get(article.id);
    if (existing?.status !== 'found' || existing.url !== result.archive_url) {
      const provider = article.snapshot === result.archive_url ? article.archive_provider : undefined;
      archiveStates.set(article.id, { status: 'found', url: result.archive_url, provider });
    }
    renderArchive(article);
  } else if (['archive_miss', 'archive_timeout', 'archive_unavailable'].includes(result?.reason)) {
    if (archiveStates.get(article.id)?.status !== 'found') {
      archiveStates.set(article.id, { status: result.reason.slice('archive_'.length), fromReader: true });
      renderArchive(article);
    }
  }
}

function followRefresh(start) {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      if (start) refreshDisplay('Checking feeds…');
      let state = await api('refresh', start ? {} : undefined);
      if (!start && state.status !== 'running') {
        if (state.edition === 'empty' && main.querySelector('.empty')) {
          refreshDisplay('No edition available. Check feed status in Sources.');
        }
        return;
      }
      while (state.status === 'running') {
        refreshDisplay('Checking feeds…');
        await pause(700);
        state = await api('refresh');
      }
      const params = pageParams();
      refreshDisplay('');
      if (state.status === 'error') throw new Error(state.error);
      if (state.edition === 'published') changed('refresh');
      if (state.edition === 'published' && !params.page && !params.story && !params.article
          && (start || !params.date || params.date === state.day)) {
        if (start) history.replaceState({ scroll: 0 }, '', locationFor({ date: state.day, view: params.view }));
        await render({ noRefreshCheck: true });
      }
      if (state.edition === 'published') notify('Today’s edition is ready.');
      else if (state.edition === 'existing' && state.errors?.length < state.feeds_checked) notify('Feeds refreshed. The published edition keeps its original selection.');
      else if (state.edition === 'empty' || state.errors?.length) {
        const message = state.feeds_checked ? 'No new edition. Check feed status in Sources.'
          : 'No feeds are enabled. Add or enable a feed in Sources.';
        refreshDisplay(message);
        notify(message);
      }
    } catch (error) {
      refreshDisplay(error.message);
      notify(error.message);
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function checkRefresh() {
  await followRefresh(false);
}

function renderArchive(article) {
  for (const block of document.querySelectorAll(`[data-reader="${article.id}"] [data-reading-options]`)) {
    const hadFocus = block.contains(document.activeElement);
    block.innerHTML = readerActions(article);
    if (hadFocus) block.querySelector('[data-action="archive"]:enabled, a:nth-child(2), a')?.focus({ preventScroll: true });
  }
}

async function findArchive(article) {
  if (archiveStates.get(article.id)?.status === 'pending') return;
  const path = `articles/${article.id}/archive`;
  archiveStates.set(article.id, { status: 'pending' });
  renderArchive(article);
  try {
    let result = await api(path, {});
    while (result.status === 'pending') {
      await pause(700);
      result = await api(path);
    }
    if (result.status === 'found' || archiveStates.get(article.id)?.status !== 'found') {
      archiveStates.set(article.id, result);
    }
    if (result.status === 'found') {
      article.snapshot = result.url;
      article.archive_provider = result.provider;
    }
  } catch (error) {
    if (archiveStates.get(article.id)?.status !== 'found') archiveStates.set(article.id, { status: 'unavailable' });
    notify(error.message);
  }
  renderArchive(article);
}

async function updateArticle(article, action, button) {
  const item = currentItem(button);
  if (article.busy) return;
  article.busy = true;
  try {
    if (action === 'save') {
      const { saved } = await api(`articles/${article.id}/save`, { value: !article.saved });
      article.saved = saved;
      const params = pageParams();
      if (params.page === 'picks') {
        const batch = previousPickBatch(params.date);
        const stored = batch?.recommendations.find(item => item.id === article.id);
        if (stored) {
          stored.saved = saved;
          storePickBatch(params.date, batch);
        }
      }

      if (item && main.querySelector('.receiver')) { await render(); return; }
      notify(saved ? 'Saved for later.' : 'Removed from saved articles.');
      if (params.page === 'saved' && !params.article) {
        await render();
        return;
      }
    } else {
      const selected = action === 'like' ? 1 : -1;
      const { rating } = await api(`articles/${article.id}/feedback`, { value: article.rating === selected ? 0 : selected });
      article.rating = rating;
      notify(rating ? 'Feedback saved for future editions.' : 'Feedback cleared.');
    }
    for (const button of main.querySelectorAll(`[data-controls] button[data-id="${article.id}"]`)) {
      const key = button.dataset.action;
      const active = key === 'save' ? article.saved : article.rating === (key === 'like' ? 1 : -1);
      button.setAttribute('aria-pressed', Boolean(active));
      if (key === 'save') {
        button.title = article.saved ? 'Remove saved article' : 'Save article';
        button.setAttribute('aria-label', button.title);
      }
    }
  } finally {
    article.busy = false;
  }
}


document.addEventListener('keydown', (event) => {
  if (dial?.items.length && ['ArrowRight', 'ArrowLeft'].includes(event.key) &&
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !event.target.closest('input, textarea, select, details[open], dialog, [contenteditable="true"]')) {
    event.preventDefault();
    const links = [...main.querySelectorAll('#tuned-title, .lineup-story h3 a')];
    const focused = links.indexOf(document.activeElement);
    const index = focused < 0 && event.key === 'ArrowLeft' ? 0 : focused;
    links[(index + (event.key === 'ArrowRight' ? 1 : -1) + links.length) % links.length]?.focus();
    return;
  }
  if (event.key !== 'Escape') return;
  const menu = event.target.closest('.options-menu[open]');
  if (menu) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});

document.addEventListener('click', async (event) => {
  for (const menu of main.querySelectorAll('.options-menu[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
  const anchor = event.target.closest('a[data-nav]');
  if (anchor && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    const url = anchor.getAttribute('href');
    const lineupRow = anchor.closest('[data-lineup]');
    if (lineupRow && dial) history.replaceState({ ...history.state, tunedId: dial.items[Number(lineupRow.dataset.lineup)].id }, '');
    const back = history.state?.back;
    if (anchor.hasAttribute('data-back') && back) {
      const expected = routeQuery(url);
      const prior = routeQuery(back);
      if (['page', 'story', 'article', 'view'].every((key) => prior.get(key) === expected.get(key)) &&
          (!prior.has('date') || prior.get('date') === expected.get('date'))) {
        history.back();
        return;
      }
    }
    if (anchor.hasAttribute('data-back')) {
      const target = routeQuery(url);
      if (!target.has('page') && !target.has('story') && !target.has('article')) {
        const saved = history.state?.editionReturn;
        const params = pageParams();
        const tunedId = Number(params.view === 'for-you' ? params.article : params.story);
        if (saved && (!target.has('date') || routeQuery(saved.url).get('date') === target.get('date') || !routeQuery(saved.url).has('date'))) return nav(saved.url, false, { scroll: saved.scroll, focus: saved.focus, tunedId: saved.tunedId });
        return nav(url, false, { scroll: 0, tunedId });
      }
    }
    nav(url, anchor.hasAttribute('data-detail'));
    return;
  }
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  try {
    if (action === 'follow-thread') {
      button.disabled = true;
      const value = button.getAttribute('aria-pressed') !== 'true';
      const result = await api(`threads/${Number(button.dataset.thread)}/follow`, { following: value, story_id: Number(button.dataset.story) });
      button.setAttribute('aria-pressed', String(result.following));
      button.querySelector('span').textContent = result.following ? 'Following story' : 'Follow story';
      notify(result.following ? 'Future developments will appear in Library → Followed stories.' : 'Story removed from Following.');
      return;
    }
    if (action === 'save-story') {
      button.disabled = true;
      const value = button.getAttribute('aria-pressed') !== 'true';
      await api(`stories/${Number(button.dataset.id)}/save`, { value });
      await render();
      notify(value ? 'Story saved.' : 'Story removed.');
      return;
    }
    if (action === 'continue-reader') {
      button.disabled = true;
      button.textContent = 'Loading article…';
      await loadArticleReader(articles.get(Number(button.dataset.id)), renderToken);
      if (button.isConnected) { button.disabled = false; button.textContent = 'Retry full article'; }
      return;
    }
    if (action === 'fewer-deals') {
      await api('preferences/deals', { fewer: true });
      notify('Fewer shopping deals in future editions.');
      return;
    }
    if (action === 'more-picks') {
      button.disabled = true;
      const day = pageParams().date;
      const token = renderToken;
      try {
        await loadPickBatch(day, pageRequest?.signal, true);
        if (token === renderToken) await render({ focus: true });
      } finally { button.disabled = false; }
      return;
    }
    if (action === 'rate-pick') {
      const { date, article } = pageParams();
      const id = Number(button.dataset.id);
      const rating = Number(button.dataset.rating);
      const group = button.closest('fieldset');
      const token = renderToken;
      group.disabled = true;
      try {
        await api(`articles/${id}/feedback`, { value: rating, explicit: true });
        const batch = previousPickBatch(date);
        if (batch) {
          batch.rated[id] = rating;
          storePickBatch(date, batch);
        }
        if (token === renderToken) {
          notify('Rating saved.');
          if (article) nav(locationFor({ page: 'picks', date }));
          else await render();
        }
      } finally { group.disabled = false; }
      return;
    }
    if (action === 'decide') {
      const item = currentItem(button);
      const token = renderToken;
      const controls = button.closest('.story-reaction, .edition-decisions')?.querySelectorAll('[data-action="decide"]') || [button];
      for (const control of controls) control.disabled = true;
      try {
        const rating = button.dataset.rating === undefined ? undefined : Number(button.dataset.rating);
        if (button.dataset.value && ![-1, 0, 1].includes(rating)) throw new Error('Choose a rating to finish this story.');
        await decide(item, button.dataset.value, rating);
        if (renderToken !== token) return;
        const params = pageParams();
        if (button.dataset.next) return nav(button.dataset.next, true);
        if (params.article || params.story) return nav(locationFor({ date: params.date, view: params.view === 'for-you' ? 'for-you' : '' }));
        await render();
        document.getElementById('rate-story-' + item.id)?.focus({ preventScroll: true });
      } finally {
        for (const control of controls) control.disabled = false;
      }
    }
    if (action === 'reading-size' && Object.hasOwn(readingSizes, button.dataset.size)) {
      readingSize = button.dataset.size;
      button.closest('.reading-page').dataset.size = readingSize;
      const menu = button.closest('details');
      for (const option of menu.querySelectorAll('[data-size]')) option.setAttribute('aria-pressed', option === button);
      menu.open = false;
      menu.querySelector('summary').focus();
      try { localStorage.setItem(storageKey('daymark.reader.size'), readingSize); } catch { /* Keep the in-memory choice. */ }
      return;
    }
    if (action === 'retry-page') return await render({ focus: true });
    if (action === 'retry-session') {
      button.disabled = true;
      return await loadSession();
    }
    if (action === 'sign-out') {
      button.disabled = true;
      await api('auth/sign-out', {});
      showSignIn();
      return;
    }
    if (action === 'refresh') {
      const menu = button.closest('details');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
      return await followRefresh(true);
    }
    if (action === 'topic') {
      button.disabled = true;
      const follow = button.getAttribute('aria-pressed') !== 'true';
      await api('topics', { topic: button.dataset.topic, follow });
      button.setAttribute('aria-pressed', follow);
      return;
    }
    if (action === 'remove-domain') {
      await api('paywalls', { domain: button.dataset.domain, remove: true });
      button.closest('li')?.remove();
      return;
    }
    const article = articles.get(Number(button.dataset.id));
    if (article && action === 'archive') return await findArchive(article);
    if (article) await updateArticle(article, action, button);
  } catch (error) {
    notify(error.message);
  } finally {
    if (['topic', 'sign-out', 'retry-session', 'save-story', 'decide', 'follow-thread'].includes(action)) button.disabled = false;
  }
});

document.addEventListener('change', async (event) => {
  const input = event.target;
  if (input.id === 'fewer-deals') {
    input.disabled = true;
    try { await api('preferences/deals', { fewer: input.checked }); }
    catch (error) { input.checked = !input.checked; notify(error.message); }
    finally { input.disabled = false; }
    return;
  }
  if (input.id === 'reader-jump' && input.value) return nav(input.value, true);
  if (input.id === 'edition-select') return nav(locationFor({ date: input.value, view: pageParams().view }));
  if (input.dataset.feed) {
    const value = input.checked;
    input.disabled = true;
    try {
      await api(`feeds/${input.dataset.feed}`, { [input.dataset.field]: value });
    } catch (error) {
      input.checked = !value;
      notify(error.message);
    } finally {
      input.disabled = false;
    }
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.id === 'sign-in') {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    const status = form.querySelector('.sign-in-status');
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    button.textContent = 'Signing in…';
    status.hidden = true;
    try {
      await api('auth/sign-in', { email: values.email.trim(), password: values.password });
      form.reset();
      session = { enabled: true, authenticated: true };
      await render({ focus: true });
    } catch (error) {
      status.textContent = error.status === 401
        ? 'Check your email and password and try again.' : 'Couldn’t sign in. Try again in a moment.';
      status.hidden = false;
      form.elements.password.value = '';
      form.elements.password.focus({ preventScroll: true });
    } finally {
      button.disabled = false;
      button.textContent = 'Sign in';
    }
    return;
  }
  if (!['add-feed', 'add-paywall'].includes(form.id)) return;
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  const feed = form.id === 'add-feed';
  button.textContent = feed ? 'Checking feed…' : 'Adding…';
  try {
    const values = Object.fromEntries(new FormData(form));
    const result = await api(feed ? 'feeds' : 'paywalls', values);
    notify(feed ? `Added ${result.name}.` : 'Publisher domain added.');
    await render({ restore: { scroll: window.scrollY } });
    document.querySelector(`#${form.id} input`)?.focus({ preventScroll: true });
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
    button.textContent = feed ? 'Add feed' : 'Add domain';
  }
});

window.addEventListener('popstate', (event) => render({ restore: event.state || { scroll: 0 } }));
if (offline) {
  document.querySelector('.skip').addEventListener('click', event => {
    event.preventDefault();
    main.focus();
    main.scrollIntoView();
  });
}
if (pilot) {
  for (const brand of document.querySelectorAll('.brand, .footer-brand')) brand.href = locationFor();
  footerSources.href = locationFor({ page: 'sources' });
}
loadSession();
