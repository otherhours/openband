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

history.scrollRestoration = 'manual';
history.replaceState({ ...(history.state || {}), scroll: history.state?.scroll || 0 }, '');

function locationFor(params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return query.size ? `/?${query}` : '/';
}

function pageParams() {
  return Object.fromEntries(new URLSearchParams(location.search));
}

function httpURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

async function api(path, payload, signal) {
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
  const previous = location.pathname + location.search;
  if (url === previous) return;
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
    ['edition', 'Daily dial', 'dial', { date: params.date }], ['personal', 'For you', 'spark', { date: params.date, view: 'for-you' }],
    ['saved', 'Saved', 'bookmark', { page: 'saved' }], ['sources', 'Sources', 'sliders', { page: 'sources' }],
  ];
  navigation.innerHTML = routes.map(([key, label, icon, route]) =>
    `<a href="${locationFor(route)}" data-nav ${active === key ? 'aria-current="page"' : ''}>${glyph(icon)}${label}</a>`).join('');
  document.querySelector('#header-utility').innerHTML = `<span class="station-id"><span class="equalizer" aria-hidden="true"></span>Otherhours</span>
    ${session.enabled ? `<button type="button" class="sign-out" data-action="sign-out" aria-label="Sign out" title="Sign out">${glyph('signOut')}</button>` : ''}`;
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
        <button class="primary" type="button" data-action="retry-session">Try again</button>
      </section>`;
      return;
    }
  }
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
    </form></div>
  </section>`;
}

function showSignIn(message = '') {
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
  const historyLog = JSON.parse(localStorage.getItem('daymark.opened.v1'));
  if (historyLog && typeof historyLog === 'object' && !Array.isArray(historyLog)) readingLog = historyLog;
} catch { /* The session still tracks opened stories in memory. */ }

let decisions = {};
try { decisions = JSON.parse(localStorage.getItem('openband.decisions.v1')) || {}; } catch { /* Use memory. */ }
function editionKey(day, personal) { return day + (personal ? '/for-you' : '/edition'); }
function currentItem(button) {
  const params = pageParams();
  if (params.article && params.date && (params.story || params.view === 'for-you')) {
    return { key: editionKey(params.date, params.view === 'for-you'), id: params.view === 'for-you' ? params.article : params.story };
  }
  if (main.querySelector('.lineup') && dial) {
    const index = button.closest('[data-lineup]')?.dataset.lineup ?? dial.selected;
    return { key: dial.key, id: dial.items[index].id };
  }
}
function decide(item, value) {
  if (!item) return;
  try {
    const latest = localStorage.getItem('openband.decisions.v1');
    if (latest) decisions = JSON.parse(latest) || {};
  } catch { /* Use the current in-memory decisions. */ }
  const log = decisions[item.key] ??= {};
  if (value) log[item.id] = value;
  else delete log[item.id];
  try { localStorage.setItem('openband.decisions.v1', JSON.stringify(decisions)); } catch { /* Use memory. */ }
}
function recordOpened(params) {
  const id = params.view === 'for-you' ? params.article : params.story;
  if (!params.date || !id) return;
  const key = params.date + (params.view === 'for-you' ? '/for-you' : '/edition');
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  opened.add(String(id));
  readingLog[key] = [...opened];
  try { localStorage.setItem('daymark.opened.v1', JSON.stringify(readingLog)); } catch { /* Keep this visit. */ }
}

function editionItems(edition, personal) {
  if (personal) return edition.recommendations.map((article) => ({
    id: article.id, title: article.title, topic: article.topic, excerpt: article.excerpt,
    lead: article, reason: article.reason, sourceCount: 1,
    href: articlePath(article, { date: edition.day, view: 'for-you' }),
  }));
  return edition.stories.map((story) => {
    const lead = story.coverage[0];
    const coverageHref = locationFor({ date: edition.day, story: story.id });
    return {
      id: story.id, title: story.title, topic: story.topic, excerpt: story.excerpt, credit: story.credit,
      lead, coverageHref: story.coverage.length > 1 ? coverageHref : '',
      sourceCount: new Set(story.coverage.map((item) => item.publisher)).size,
      href: lead ? articlePath(lead, { date: edition.day, story: story.id, view: 'front-page' }) : coverageHref,
    };
  });
}

function topicTag(topic) {
  const print = Object.hasOwn(printForTopic, topic) ? printForTopic[topic] : 'receiver';
  return `<span class="topic-tag tone-${print}"><i aria-hidden="true"></i>${escape(topic)}</span>`;
}

function tunedStory() {
  const { items, selected, personal } = dial;
  const item = items[selected];
  const art = selected === 0 && !personal ? 'receiver' : Object.hasOwn(printForTopic, item.topic) ? printForTopic[item.topic] : 'receiver';
  const publisher = item.lead?.publisher || item.credit;
  return `<div class="cover-art cover-${art}" aria-hidden="true"><span class="channel-stamp">CH / ${channelNumber(selected)}</span></div>
    <div class="tuned-copy">
      <div class="tuned-meta"><span class="on-air">${glyph('wave')} Now tuned</span>${topicTag(item.topic)}</div>
      <h2>${link(escape(item.title), item.href, '', true, 'tuned-title')}</h2>
      ${item.excerpt && item.excerpt !== item.title ? `<p class="tuned-excerpt">${escape(item.excerpt)}</p>` : ''}
      <div class="tuned-source">${escape(publisher)}${item.credit && item.credit !== publisher ? ` · Excerpt from ${escape(item.credit)}` : ''}
        ${item.coverageHref ? link(item.sourceCount > 1 ? `Compare ${plural(item.sourceCount, 'source')}` : 'More coverage', item.coverageHref, 'coverage-link', true) : ''}
      </div>
      <div class="tuned-actions">${link('Open story ' + glyph('book'), item.href, 'primary', true, 'open-tuned')}
      ${item.lead ? bookmark(item.lead) : ''}</div>
    </div>`;
}

function tuner() {
  const { items, selected } = dial;
  if (items.length < 2) return '';
  return `<div class="tuner">
    <div class="tuner-name">${glyph('dial')}<span>Story tuner</span></div>
    <div class="tuning-track"><div class="tick-labels" aria-hidden="true">${items.map((_, i) =>
      `<span${i === selected ? ' class="current"' : ''}>${channelNumber(i)}</span>`).join('')}</div>
      <div class="tick-marks"></div>
      <input id="tuning" type="range" min="0" max="${items.length - 1}" step="1" value="${selected}" aria-label="Tune to a story" aria-valuetext="${escape(items[selected].title)}">
    </div>
    <div class="tuner-buttons"><button type="button" data-action="tune-prev" aria-label="Previous signal" title="Previous signal">${glyph('previous')}</button><button type="button" data-action="tune-next" aria-label="Next signal" title="Next signal">${glyph('next')}</button></div>
  </div>`;
}

function lineupRow(item, index) {
  const opened = dial.opened.has(String(item.id));
  const decision = decisions[dial.key]?.[item.id];
  return `<article class="lineup-row${index === dial.selected ? ' tuned' : ''}" data-lineup="${index}">
    <button class="lineup-number" data-action="tune-row" data-position="${index}" aria-label="Tune to ${escape(item.title)}" aria-pressed="${index === dial.selected}"><span>${channelNumber(index)}</span>${glyph('wave')}</button>
    <div class="lineup-story"><div class="lineup-meta">${topicTag(item.topic)}<span class="meta-sep">/</span><span>${escape(item.lead?.publisher || item.credit)}</span>${decision || opened ? `<span class="opened">${escape(decision || 'Opened')}</span>` : ''}</div>
      <h3>${link(escape(item.title), item.href, '', true, `lineup-${item.id}`)}</h3>
      ${item.reason ? `<p class="reason">${escape(item.reason)}</p>` : ''}
    </div>
    <div class="lineup-actions">${item.coverageHref ? link(glyph('layers') + ' ' + plural(item.sourceCount, 'source'), item.coverageHref, 'source-count', true) : ''}
      ${item.lead ? bookmark(item.lead) : ''}
      <button class="quiet-button" data-action="decide" data-value="${decision ? '' : 'Passed'}">${decision ? 'Undo' : 'Pass'}</button>
      ${dial.personal ? `<details class="options-menu"><summary aria-label="Recommendation feedback">•••</summary><div class="menu-panel" data-controls>${feedbackButtons(item.lead)}</div></details>` : ''}
    </div>
  </article>`;
}

function tune(position) {
  if (!dial?.items.length) return;
  const { items } = dial;
  dial.selected = (position + items.length) % items.length;
  history.replaceState({ ...history.state, tunedId: items[dial.selected].id }, '');
  const receiver = document.querySelector('#tuned-story');
  if (receiver) receiver.innerHTML = tunedStory();
  document.querySelectorAll('[data-lineup]').forEach((row, i) => {
    row.classList.toggle('tuned', i === dial.selected);
    row.querySelector('.lineup-number').setAttribute('aria-pressed', String(i === dial.selected));
  });
  const range = document.querySelector('#tuning');
  if (range) {
    range.value = dial.selected;
    range.setAttribute('aria-valuetext', items[dial.selected].title);
    document.querySelectorAll('.tick-labels span').forEach((label, i) => label.classList.toggle('current', i === dial.selected));
  }
}

function seekStory() {
  if (!dial || dial.items.length < 2) return;
  const indices = dial.items.map((_, index) => index);
  const unread = indices.filter(index => !decisions[dial.key]?.[dial.items[index].id]);
  if (!unread.length) return;
  const pool = unread;
  const choices = pool.length > 1 ? pool.filter(index => index !== dial.selected) : pool;
  tune(choices[Math.floor(Math.random() * choices.length)]);
}

function dateBar(data, day) {
  const dates = Array.from(new Set([data.today, ...data.dates, day])).sort().reverse();
  return `<div class="edition-controls"><label class="date-select">${glyph('calendar')}
    <span>${escape(formatDate(day, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>${glyph('downChevron')}
    <select id="edition-select" aria-label="Browse editions">${dates.map((value) => `<option value="${value}"${value === day ? ' selected' : ''}>${shortDate(value)}</option>`).join('')}</select></label>
    <details class="options-menu"><summary aria-label="Edition options" title="Edition options">•••</summary>
      <div class="menu-panel"><button type="button" data-action="refresh" class="quiet-button">${glyph('refresh')} Refresh feeds</button></div>
    </details></div>`;
}

function editionPage(data, params) {
  const { edition } = data;
  const day = edition?.day || params.date || data.today;
  const personal = params.view === 'for-you';
  const title = personal ? 'For <em>you.</em>' : 'The Daily <em>Dial.</em>';
  const items = edition ? editionItems(edition, personal) : [];
  for (const item of items) if (item.lead) remember(item.lead);
  const key = day + (personal ? '/for-you' : '/edition');
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  dial = { key, personal, opened, items, selected: Math.max(0, items.findIndex((item) => item.id === history.state?.tunedId)) };
  const handled = items.filter(item => decisions[key]?.[item.id]).length;
  const header = `<header class="issue-header"><div><div class="kicker"><span class="signal-bars" aria-hidden="true"></span>${personal ? 'Personal edition' : 'Morning edition'}</div><h1>${title}</h1></div>
    ${dateBar(data, day)}</header><div class="edition-progress" id="edition-progress" role="status" hidden></div>`;
  if (!edition) return header + empty('Off the air', day === data.today ? 'Refresh your feeds to publish today’s edition.' : 'Choose another date to browse a published edition.',
    day === data.today ? '<button type="button" class="primary" data-action="refresh">Refresh feeds</button>' : '');
  if (!items.length) return header + empty(personal ? 'Find your frequency' : 'No stories in this edition', personal ? 'Follow topics or sources to shape your next personal edition.' : 'Choose another edition from the date menu.',
    personal ? link('Explore sources', locationFor({ page: 'sources' }), 'primary') : '');
  const finished = handled === items.length;
  return header + (finished ? '<section class="empty"><h2>You’re caught up.</h2><p>You’ve finished this lineup.</p></section>' : `<section class="receiver" aria-label="Story receiver"><div id="tuned-story" class="tuned-story" aria-live="polite" aria-atomic="true">${tunedStory()}</div>${tuner()}</section>`) + `
    <section class="lineup" aria-label="${personal ? 'For You' : 'Edition lineup'}"><header class="lineup-heading">
      <div><h2>The lineup</h2><span class="lineup-total">${channelNumber(items.length - 1)}</span></div>
      <div class="lineup-tools"><span class="read-count">${`${handled} / ${items.length} finished`}</span>${items.length > 1 && handled < items.length ? `<button class="action-button" data-action="seek">${glyph('shuffle')} Seek next</button>` : ''}</div>
    </header>${items.map(lineupRow).join('')}
    ${personal ? link('Edit your interests', locationFor({ page: 'sources' }), 'subtle-link') : ''}</section>`;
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
    return { label: `Full text from ${article.publisher}’s feed`, body: `<div class="article-body">${article.body}</div>` };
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
      <p class="reader-state${article.full_text ? ' sr-only' : ''}" data-reader-status role="status">${escape(content.label)}</p>
      <div data-reader-content${article.full_text || article.preview ? '' : ' aria-busy="true"'}>${content.body}</div>
    </div>
    ${article.preview && article.resolved ? `<button class="action-button" data-action="continue-reader" data-id="${article.id}">Continue reading in Openband</button>` : ''}
    <div data-reading-options>${readerActions(article)}</div>
    <div class="reader-feedback" data-controls><span>More stories like this?</span>${feedbackButtons(article)}
      ${article.shopping_deal ? '<button class="quiet-button" data-action="fewer-deals">Fewer deals</button>' : ''}</div>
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

function coverageSection(story, day, inEdition = false) {
  return `<section class="coverage" aria-label="Coverage">
    ${inEdition ? '' : '<h2>Coverage</h2>'}
    ${story.coverage.map((article) => {
      const href = articlePath(article, { date: day, story: story.id, view: inEdition ? 'front-page' : '' });
      return `<div class="coverage-article">
        <span class="publisher-name">${escape(article.publisher)}</span>
        <h3>${link(escape(article.title), href, '', true, `coverage-${story.id}-${article.id}`)}</h3>
      </div>`;
    }).join('')}
  </section>`;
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

function storyPage(story, edition) {
  const route = locationFor({ date: edition.day });
  return `<div class="reading-page story-overview">
    ${backLink(route, 'Back to edition')}
    <header class="reading-header">
      <div class="eyebrow">${escape(story.topic)}<span class="middle-dot">·</span>${shortDate(edition.day)}</div>
      <h1>${escape(story.title)}</h1>
      ${storyIntro(story)}
    </header>
    ${coverageSection(story, edition.day)}
  </div>`;
}

const readingSizes = { compact: 'Compact', standard: 'Standard', large: 'Large' };
let readingSize = 'standard';
try {
  const saved = localStorage.getItem('daymark.reader.size');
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
  const nextStory = index >= 0 ? edition.stories[index + 1] : null;
  const next = position < 0 ? null : personal ? recommendations[position + 1] : nextStory?.coverage[0];
  const series = astronomyPicture(article);
  const published = new Date(article.published);
  const date = article.published && !Number.isNaN(published.getTime())
    ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(published) : '';
  const coverage = params.story && params.view !== 'front-page';
  const target = coverage ? locationFor({ date: params.date, story: params.story })
    : params.page === 'saved' ? locationFor({ page: 'saved' })
    : locationFor({ date: params.date, view: params.view === 'for-you' ? params.view : '' });
  const back = coverage ? 'Back to coverage' : params.page === 'saved' ? 'Back to saved' : 'Back to edition';
  return `<div class="reading-page" data-size="${readingSize}"${series ? ' data-astronomy' : ''}>
    <div class="reader-location">${backLink(target, personal ? 'Back to For You' : back)}
      ${position >= 0 ? `<span>${personal ? 'For you' : 'Daily dial'} · ${position + 1} of ${total}</span>` : ''}</div>
    <header class="reading-header">
      <div class="eyebrow">${series ? 'Astronomy Picture of the Day' : escape(article.topic)}</div>
      <h1>${escape(series ? article.title.replace(/^APOD:\s*(?:\d{4} [A-Za-z]+ \d{1,2} [–—-]\s*)?/i, '') : article.title)}</h1>
      <div class="reader-byline">
        ${external(escape(article.publisher), article.url, 'publisher-link') || escape(article.publisher)}
        ${date ? `<time datetime="${escape(article.published)}">${escape(date)}</time>` : ''}${bookmark(article)}${typeControl()}
      </div>
    </header>
    ${readerBlock(article)}
    ${position >= 0 ? '<div class="edition-decisions"><button class="action-button" data-action="decide" data-value="Read">Mark read</button><button class="quiet-button" data-action="decide" data-value="Passed">Pass</button></div>' : ''}
    ${story?.coverage.length > 1 ? `<aside class="related-coverage" aria-label="Compare sources">
      <h2>Compare sources</h2>
      <ul>${story.coverage.filter((candidate) => candidate.id !== article.id).map((candidate) => `<li>
        <span class="eyebrow">${escape(candidate.publisher)}</span>
        ${link(escape(candidate.title), articlePath(candidate, { date: params.date, story: params.story, view: params.view }), '', true, `related-${candidate.id}`)}
      </li>`).join('')}</ul>
    </aside>` : ''}
    ${next ? `<nav class="next-story" aria-label="Next story"><span class="eyebrow">${personal ? 'Next in For You' : 'Next in this edition'}</span>
      ${link(escape(personal ? next.title : nextStory.title) + ' ' + glyph('next'), articlePath(next, { date: edition.day, story: nextStory?.id, view: personal ? 'for-you' : 'front-page' }), '', true, 'next-story')}
    </nav>` : position >= 0 && position + 1 === total ? `<nav class="next-story"><span class="eyebrow">End of ${personal ? 'For You' : 'the daily dial'}</span>${backLink(target, back)}</nav>` : ''}
  </div>`;
}

function savedPage(items) {
  return `<div class="management-page"><header class="management-header"><div class="kicker">${glyph('bookmark')} Saved articles</div><h1>Your <em>collection.</em></h1><p>${plural(items.length, 'saved story', 'saved stories')}</p></header>
    ${items.length ? `<div class="saved-list">${items.map((article) => {
      remember(article);
      return `<article class="saved-row"><div><div class="lineup-meta">${topicTag(article.topic)}<span>/</span>${escape(article.publisher)}</div><h2>${link(escape(article.title), articlePath(article, { page: 'saved' }), '', true, `saved-${article.id}`)}</h2></div>${bookmark(article)}</article>`;
    }).join('')}</div>` : empty('Keep a good find', 'Use the bookmark on any story to add it to your collection.', link('Browse the edition', locationFor({}), 'primary'))}</div>`;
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
        <label class="switch-label"><input type="checkbox" data-feed="${feed.id}" data-field="following" aria-label="Follow ${escape(feed.name)}"${feed.following ? ' checked' : ''}> Follow</label>
        <label class="switch-label"><input type="checkbox" data-feed="${feed.id}" data-field="enabled" aria-label="Enable ${escape(feed.name)}"${feed.enabled ? ' checked' : ''}> Enabled</label>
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

function pageStatus(title, content) {
  return `<div class="management-page"><header class="management-header"><h1>${escape(title)}</h1></header>${content}</div>`;
}

async function render(options = {}) {
  if (!session) return;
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
  const params = pageParams();
  navBar(params);
  const articleId = /^\d+$/.test(params.article) ? params.article : '';
  const route = articleId ? 'article' : params.page || (params.story ? 'story' : 'edition');
  const pageNames = { article: 'Article', edition: 'Edition', saved: 'Saved articles', sources: 'Sources & interests', story: 'Story' };
  const title = Object.hasOwn(pageNames, route) ? pageNames[route] : pageNames.edition;
  if (options.focus || options.restore || !main.querySelector('h1')) {
    main.innerHTML = pageStatus(title, '<p class="quiet page-loading" role="status">Loading…</p>');
    document.title = `${title} · Openband`;
    if (options.focus) main.focus({ preventScroll: true });
  }

  const controller = new AbortController();
  pageRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const get = (path) => api(path, undefined, controller.signal);
  const editionPath = `edition${params.date ? `?${new URLSearchParams({ date: params.date })}` : ''}`;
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
    } else if (params.page === 'saved') {
      html = savedPage(await get('saved'));
    } else if (params.page === 'sources') {
      html = sourcesPage(await get('preferences'));
    } else {
      const data = await get(editionPath);
      const story = params.story && data.edition?.stories.find((item) => item.id === Number(params.story));
      html = story ? readerLayout(storyPage(story, data.edition), data.edition, params) : editionPage(data, params);
    }
    if (token !== renderToken) return;
    if (articleId) recordOpened(params);
    main.innerHTML = html;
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
      else if (options.focus && main.querySelector('.reader-layout') && heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      } else if (options.focus) main.focus({ preventScroll: true });
      const rail = main.querySelector('.reader-lineup ol');
      const selected = rail?.querySelector('[aria-current]');
      if (selected && rail.clientHeight && selected.getBoundingClientRect().bottom > rail.getBoundingClientRect().bottom) {
        rail.scrollTop += selected.getBoundingClientRect().bottom - rail.getBoundingClientRect().bottom;
      }
      if (options.restore) window.scrollTo(0, options.restore.scroll || 0);
    });
    if (!params.page && !params.article && !params.story) {
      if (refreshPromise) refreshDisplay('Checking feeds…');
      else if (!options.noRefreshCheck) checkRefresh();
    }
    if (displayedArticle && !displayedArticle.full_text && !displayedArticle.preview) loadArticleReader(displayedArticle, token);
  } catch (error) {
    if (token !== renderToken) return;
    const message = controller.signal.aborted ? 'The request took too long.' : error.message;
    main.innerHTML = pageStatus(title, `<div class="empty">
      <h2>Couldn’t load this page</h2>
      <p role="alert">${escape(message)}</p>
      <button class="primary" type="button" data-action="retry-page">Try again</button>
    </div>`);
  } finally {
    clearTimeout(timeout);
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
      if (saved || decisions[item?.key]?.[item?.id] === 'Saved') decide(item, saved ? 'Saved' : '');
      if (item && main.querySelector('.lineup')) { await render(); return; }
      notify(saved ? 'Saved for later.' : 'Removed from saved articles.');
      const params = pageParams();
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
    const canonical = (path) => new URL(path, location.origin).searchParams;
    const lineupRow = anchor.closest('[data-lineup]');
    if (lineupRow && dial) history.replaceState({ ...history.state, tunedId: dial.items[Number(lineupRow.dataset.lineup)].id }, '');
    const back = history.state?.back;
    if (anchor.hasAttribute('data-back') && back) {
      const expected = canonical(url);
      const prior = canonical(back);
      if (['page', 'story', 'article', 'view'].every((key) => prior.get(key) === expected.get(key)) &&
          (!prior.has('date') || prior.get('date') === expected.get('date'))) {
        history.back();
        return;
      }
    }
    if (anchor.hasAttribute('data-back')) {
      const target = canonical(url);
      if (!target.has('page') && !target.has('story') && !target.has('article')) {
        const saved = history.state?.editionReturn;
        const params = pageParams();
        const tunedId = Number(params.view === 'for-you' ? params.article : params.story);
        if (saved) return nav(saved.url, false, { scroll: saved.scroll, focus: saved.focus, tunedId: saved.tunedId });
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
    if (action === 'decide') {
      const item = currentItem(button);
      decide(item, button.dataset.value);
      const params = pageParams();
      if (params.article) return nav(locationFor({ date: params.date, view: params.view === 'for-you' ? 'for-you' : '' }));
      return render();
    }
    if (action === 'seek' || action === 'tune-row') {
      if (action === 'seek') seekStory();
      else tune(Number(button.dataset.position));
      document.querySelector('#open-tuned')?.focus({ preventScroll: true });
      document.querySelector('.receiver')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (action === 'tune-prev' || action === 'tune-next') {
      if (dial) tune(dial.selected + (action === 'tune-prev' ? -1 : 1));
      return;
    }
    if (action === 'reading-size' && Object.hasOwn(readingSizes, button.dataset.size)) {
      readingSize = button.dataset.size;
      button.closest('.reading-page').dataset.size = readingSize;
      const menu = button.closest('details');
      for (const option of menu.querySelectorAll('[data-size]')) option.setAttribute('aria-pressed', option === button);
      menu.open = false;
      menu.querySelector('summary').focus();
      try { localStorage.setItem('daymark.reader.size', readingSize); } catch { /* Keep the in-memory choice. */ }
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
    if (['topic', 'sign-out', 'retry-session'].includes(action)) button.disabled = false;
  }
});

document.addEventListener('input', (event) => {
  if (event.target.id === 'tuning') tune(Number(event.target.value));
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
  if (input.id === 'reader-jump') return nav(input.value, true);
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
loadSession();
