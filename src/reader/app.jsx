import React from 'react';
import {
  offline,
  pilot,
  storageKey,
  articles,
  archiveStates,
  remember,
  httpURL,
  locationFor,
  routeQuery,
  pageParams,
  editionKey,
  editionItems,
  editionBack,
  readingSizes,
  astronomyPicture,
} from './model.js';
import { glyph, link, external, empty, backLink } from './controls.jsx';
import { TodayPage } from './TodayPage.jsx';
import { PersonalWorkspace } from './PersonalWorkspace.jsx';
import { SavedPage, FollowingPage, PicksPage, threadRow, libraryTabs } from './Library.jsx';
import { SourcesPage } from './SourcesPage.jsx';
import { StoryPage } from './StoryPage.jsx';
import { ArticlePage, readerContent, readerExcerpt, readerActions, ReaderLayout } from './ArticlePage.jsx';

import { paint } from './render.jsx';
const utility = document.querySelector('#header-utility');
const main = document.querySelector('#main');
const navigation = document.querySelector('#navigation');
const footerSources = document.querySelector('#footer-sources');
const toast = document.querySelector('#toast');

let renderRevision = 0;
let toastTimer;
let refreshPromise;
let session;
let pageRequest;
let readerRequest;

const pilotLink = (
  <a href="/app?demo=1" className="action-button">
    Explore sample editions
  </a>
);

history.scrollRestoration = 'manual';
history.replaceState({ ...(history.state || {}), scroll: history.state?.scroll || 0 }, '');

// This cache lives only in the open reader tab. Auth and transient job results
// always come from the server. Store snapshots because rendering mutates articles.

const responses = new Map();
let cacheRevision = 0;
let lastPreferences;
function forgetPreferences() {
  lastPreferences = undefined;
  try {
    sessionStorage.removeItem('openband.preferences');
  } catch {
    /* Optional storage. */
  }
}
const changes =
  !pilot && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('openband.reader-changes') : null;

function invalidate(path) {
  cacheRevision++;
  if (path.startsWith('auth/')) {
    pickBatches.clear();
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith(storageKey('openband.picks.'))) sessionStorage.removeItem(key);
      }
    } catch {
      /* Storage is optional. */
    }
  }
  if (path.startsWith('auth/') || path.startsWith('feeds/') || path.startsWith('preferences/') ||
      ['feeds', 'topics', 'paywalls'].includes(path)) forgetPreferences();
  const progress = path.match(/^articles\/(\d+)\/progress$/);
  for (const key of responses.keys()) {
    if (progress && key !== 'following' && key !== 'articles/' + progress[1]) continue;
    if (path.startsWith('threads/') && key !== 'following' && !key.startsWith('threads/')) continue;
    if (path === 'decisions/import' && !key.startsWith('edition')) continue;
    if (
      key.endsWith('/reader') &&
      !path.startsWith('auth/') &&
      path !== 'refresh' &&
      path !== key.replace('/reader', '/archive')
    )
      continue;
    responses.delete(key);
  }
}

function changed(path) {
  invalidate(path);
  changes?.postMessage(path);
}

if (changes)
  changes.onmessage = (event) => {
    if (typeof event.data !== 'string') return;
    invalidate(event.data);
    if (event.data.startsWith('auth/')) location.reload();
  };

function keep(path, result, ttl) {
  responses.delete(path);
  responses.set(path, { value: structuredClone(result), expires: Date.now() + ttl });
  if (responses.size > 48) responses.delete(responses.keys().next().value);
}

function articleRoute(path) {
  return path.match(/^articles\/([0-9]{1,20})(\/reader)?$/);
}

function lifetime(path) {
  if (path === 'edition') return 60_000;
  if (path.startsWith('edition?') || articleRoute(path)) return 15 * 60_000;
  if (['preferences', 'following', 'saved', 'saved?stories=1'].includes(path) || path.startsWith('threads/'))
    return 60_000;
  if (path === 'refresh') return 30_000;
  return 0;
}

async function api(path, payload, signal) {
  if (pilot) return window.OpenbandPilot.api(path, payload, signal);
  const reader = Boolean(articleRoute(path)?.[2]);
  const ttl = payload === undefined || reader ? lifetime(path) : 0;
  const revision = cacheRevision;
  const cached = ttl && responses.get(path);
  signal?.throwIfAborted();
  if (cached && cached.expires > Date.now()) return structuredClone(cached.value);
  const data = await requestApi(path, payload, signal);
  if (payload !== undefined && !reader) changed(path);
  if (
    ttl &&
    revision === cacheRevision &&
    (!reader || data.status === 'ready') &&
    (path !== 'refresh' || ['idle', 'done'].includes(data.status))
  ) {
    keep(path, data, ttl);
    // Clicking the lead uses the dated URL for the issue just loaded on Today.

    if (path === 'edition' && data.edition?.day) {
      keep('edition?date=' + data.edition.day, data, lifetime('edition?'));
    }
  }
  return data;
}

async function requestApi(path, payload, signal) {
  const options =
    payload === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        };
  const response = await fetch(`/api/${path}`, { ...options, signal });
  if (response.ok) return response.json();
  if (
    response.status === 401 &&
    !signal?.aborted &&
    session?.enabled &&
    session.authenticated &&
    !path.startsWith('auth/')
  ) {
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
  if (!pilot && url === '/app') {
    location.assign('/app');
    return;
  }
  const previous = offline ? location.hash || locationFor() : location.pathname + location.search;
  if (url === previous) return;
  window.OpenbandReading?.leave();
  const leaving = { ...history.state, scroll: window.scrollY, focus: document.activeElement?.id || null };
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

function navBar(params) {
  const active = params.page || (params.view === 'for-you' ? 'personal' : 'edition');
  const routes = [
    ['edition', 'Today', 'dial', {}],
    ['personal', 'For you', 'spark', { view: 'for-you', date: params.date }],
    ['library', 'Library', 'bookmark', { page: 'saved' }],
    ['sources', 'Sources', 'sliders', { page: 'sources' }],
  ];
  const section = ['saved', 'following'].includes(active)
    ? 'library'
    : active === 'picks'
      ? 'personal'
      : active;
  paint(
    navigation,
    routes.map(([key, label, icon, route]) => (
      <a key={key} href={locationFor(route)} data-nav="" aria-current={section === key ? 'page' : undefined}>
        {glyph(icon)}
        {label}
      </a>
    )),
  );
  paint(
    utility,
    pilot && !offline ? (
      <a href="/" className="quiet-button">
        Exit sample
      </a>
    ) : session.enabled ? (
      <details className="options-menu">
        <summary>Account</summary>
        <div className="menu-panel">
          <button className="quiet-button" data-action="sign-out">
            Sign out
          </button>
        </div>
      </details>
    ) : (
      ''
    ),
  );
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
      paint(
        main,
        <section className="sign-in-page" aria-labelledby="auth-title">
          <h1 id="auth-title">Openband is unavailable</h1>
          <p className="quiet">Try again in a moment.</p>
          <button className="primary" type="button" data-action="retry-session">
            Try again
          </button>{' '}
          {pilotLink}
        </section>,
      );
      return;
    }
  }
  if (!pilot && (!session.enabled || session.authenticated)) {
    try {
      const settings = JSON.parse(sessionStorage.getItem('openband.preferences'));
      if (
        settings &&
        ['feeds', 'topics', 'following', 'paywalls'].every((key) => Array.isArray(settings[key]))
      )
        lastPreferences = settings;
    } catch {
      /* Optional storage. */
    }
  } else if (!pilot) forgetPreferences();
  await render();
}

function SignInPage({ message }) {
  const illustrated = pageParams().signin === '1';
  return (
    <section className="sign-in-page" aria-labelledby="auth-title">
      <div className="sign-in-art cover-receiver" aria-hidden="true"></div>
      <div className="sign-in-copy">
        <div className="kicker">
          <span className="signal-bars" aria-hidden="true"></span>Personal receiver
        </div>
        <h1 id="auth-title">
          {illustrated ? <>Read <em>&amp; Watch.</em></> : <>Tune <em>in.</em></>}
        </h1>
        <p className="quiet">{illustrated ? 'Sign in for today’s stories, deep reads, and creator videos.' : 'Sign in for your daily edition.'}</p>
        <form id="sign-in" className="sign-in-form" action="/api/auth/sign-in" method="post">
          <label htmlFor="sign-in-email">Email</label>
          <input
            id="sign-in-email"
            name="email"
            type="email"
            autoComplete="username"
            maxLength="320"
            required
          />
          <label htmlFor="sign-in-password">Password</label>
          <input
            id="sign-in-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <p className="sign-in-status" role="alert" hidden={!message}>
            {message}
          </p>
          <button className="primary" type="submit">
            Sign in
          </button>
        </form>
        {pilotLink}
      </div>
    </section>
  );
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

let dial;
let readingLog = {};
try {
  const historyLog = JSON.parse(localStorage.getItem(storageKey('daymark.opened.v1')));
  if (historyLog && typeof historyLog === 'object' && !Array.isArray(historyLog)) readingLog = historyLog;
} catch {
  /* The session still tracks opened stories in memory. */
}

let decisions = {};
try {
  decisions = JSON.parse(localStorage.getItem(storageKey('openband.decisions.v1'))) || {};
} catch {
  /* Use memory. */
}
let importingDecisions;
function importDecisions() {
  if (importingDecisions) return importingDecisions;
  importingDecisions = (async () => {
    const flag = storageKey('openband.decisions.imported.v1');
    try {
      if (localStorage.getItem(flag)) return true;
    } catch {
      /* Storage is optional. */
    }
    const entries = [];
    for (const [key, values] of Object.entries(decisions)) {
      if (!/^\d{4}-\d{2}-\d{2}\/(edition|for-you)$/.test(key) || !values || typeof values !== 'object')
        continue;
      for (const [id, value] of Object.entries(values)) {
        if (/^\d+$/.test(id) && ['Read', 'Passed', 'Saved'].includes(value)) entries.push({ key, id, value });
      }
    }
    for (let offset = 0; offset < entries.length; offset += 200) {
      const batch = {};
      for (const { key, id, value } of entries.slice(offset, offset + 200)) (batch[key] ??= {})[id] = value;
      await api('decisions/import', { decisions: batch });
    }
    try {
      localStorage.setItem(flag, '1');
    } catch {
      /* The import is idempotent. */
    }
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
  try {
    localStorage.setItem(storageKey('openband.decisions.v1'), JSON.stringify(decisions));
  } catch {
    /* Keep in memory. */
  }
}

function currentItem(button) {
  const params = pageParams();
  if (button.closest('.paper-feature, .updates-panel')) return null;
  if (params.date && (params.story || (params.article && params.view === 'for-you'))) {
    return {
      key: editionKey(params.date, params.view === 'for-you'),
      id: params.view === 'for-you' ? params.article : params.story,
    };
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
  } catch {
    /* Use the current in-memory decisions. */
  }
  await api('decisions', { key: item.key, id: Number(item.id), value, rating });
  const log = (decisions[item.key] ??= {});
  if (value) log[item.id] = value;
  else delete log[item.id];
  try {
    localStorage.setItem(storageKey('openband.decisions.v1'), JSON.stringify(decisions));
  } catch {
    /* Use memory. */
  }
}
function recordOpened(params) {
  const id = params.view === 'for-you' ? params.article : params.story;
  if (!params.date || !id) return;
  const key = params.date + (params.view === 'for-you' ? '/for-you' : '/edition');
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  opened.add(String(id));
  readingLog[key] = [...opened];
  try {
    localStorage.setItem(storageKey('daymark.opened.v1'), JSON.stringify(readingLog));
  } catch {
    /* Keep this visit. */
  }
}

async function loadEditionUpdates(container, day) {
  try {
    const following = await api('following', undefined, AbortSignal.timeout(8000));
    if (!container.isConnected) return;
    const updates = following.threads.filter((thread) => thread.unread && thread.latest?.day <= day);
    if (updates.length)
      paint(
        container.querySelector('[data-updates]'),
        <section className="updates-panel">
          <div className="lineup-heading">
            <h2>Since you last read</h2>
            {link(
              <>
                {'Following '}
                {glyph('next')}
              </>,
              locationFor({ page: 'following' }),
              'subtle-link',
            )}
          </div>
          {updates.map(threadRow)}
        </section>,
      );
  } catch {
    // The briefing remains readable when the optional following service is slow.
  }
}

function prepareEdition(data, params) {
  const { edition } = data;
  const day = edition?.day || params.date || data.today;
  const items = edition ? editionItems(edition, false) : [];
  for (const item of items) if (item.lead) remember(item.lead);
  const key = editionKey(day, false);
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key] : []);
  const ratings = edition?.ratings?.[key] || {};
  dial = { key, day, personal: false, opened, items, ratings, selected: 0 };
  return dial;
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
  } catch {
    /* An unavailable session store still permits in-tab batches. */
  }
}
function storePickBatch(day, batch) {
  pickBatches.set(day, batch);
  try {
    sessionStorage.setItem(storageKey('openband.picks.' + day), JSON.stringify(batch));
  } catch {
    /* Use memory. */
  }
}

async function loadPickBatch(day, signal, more = false) {
  const previous = previousPickBatch(day);
  if (previous && !more) return previous;
  const served = previous?.served || [];
  const query = new URLSearchParams({ date: day });
  if (served.length) query.set('exclude', served.join(','));
  const { recommendations } = await api('recommendations?' + query, undefined, signal);
  const batch = {
    served: [...new Set([...served, ...recommendations.map((item) => item.id)])],
    recommendations,
    rated: {
      ...previous?.rated,
      ...Object.fromEntries(
        recommendations.filter((item) => item.rated).map((item) => [item.id, item.rating]),
      ),
    },
  };
  storePickBatch(day, batch);
  return batch;
}

// Only quote an explicit first-person account from the displayed review.

function showPerspective(article, content) {
  if (!content || !article.title?.slice(0, 1024).match(/\b(review|hands.on|tested|impressions)\b/i)) return;
  paint(content.parentElement.querySelector('[data-perspective]'), null);
  const body = content.querySelector('.article-body');
  if (!body) return;
  const observations =
    /\b(?:I|we) (?:noticed|found|tested|tried|used|preferred|measured|spent|wore|played)\b/i;
  const sentences = [...body.querySelectorAll('p')]
    .filter((p) => !p.closest('blockquote'))
    .flatMap((p) => p.textContent.trim().match(/[^.!?]+[.!?](?=\s|$)/g) || []);
  const quote = sentences
    .map((s) => s.trim())
    .find((s) => observations.test(s) && !/["“”]/.test(s) && s.length >= 35 && s.split(/\s+/).length <= 25);
  if (!quote) return;

  const discussion = [...body.querySelectorAll('a[href]')].find(
    (a) =>
      /^(?:comments|discussion|join the discussion)$/i.test(a.textContent.trim()) && a.href !== article.url,
  );
  paint(
    content.parentElement.querySelector('[data-perspective]'),
    <aside className="review-perspective">
      <span className="eyebrow">From the review</span>
      <blockquote>{quote}</blockquote>
      {external(article.publisher, article.url)}
      {discussion && <> · {external('Discussion', discussion.href)}</>}
    </aside>,
  );
}

function personalQueue(data) {
  const day = data.edition?.day || pageParams().date || data.today;
  const items = data.edition ? editionItems(data.edition, true) : [];
  const key = editionKey(day, true);
  const opened = new Set(Array.isArray(readingLog[key]) ? readingLog[key].map(String) : []);
  const read = items.filter((item) => opened.has(String(item.id)) || decisions[key]?.[item.id]);
  const unread = items.filter((item) => !read.includes(item));
  return { day, items, read, unread };
}

let readingSize = 'standard';
try {
  const saved = localStorage.getItem(storageKey('daymark.reader.size'));
  if (Object.hasOwn(readingSizes, saved)) readingSize = saved;
} catch {
  /* Reading preferences still work for this visit. */
}

function arrangeAstronomyPicture(body) {
  if (!body) return;
  const figure = body.querySelector('figure:has(img)');
  const explanation = Array.from(body.querySelectorAll('p')).find((p) =>
    /^Explanation:\s/i.test(p.textContent.trim()),
  );
  const credits = Array.from(body.querySelectorAll('table')).find((table) =>
    Array.from(table.rows).some((row) => /^(image )?credit:?$/i.test(row.cells[0]?.textContent.trim())),
  );
  // A changed layout, including a video issue, should retain the complete feed.

  if (
    !figure ||
    !explanation ||
    !credits ||
    !(figure.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING) ||
    !(explanation.compareDocumentPosition(credits) & Node.DOCUMENT_POSITION_FOLLOWING)
  )
    return;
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
    photo.addEventListener(
      'error',
      () => {
        if (photo.src !== original.href) photo.src = original.href;
      },
      { once: true },
    );
    if (photo.complete && !photo.naturalWidth && photo.src !== original.href) photo.src = original.href;
  }
}

function pendingArticle(article, params, status) {
  const story = params.story && params.view !== 'front-page';
  const back = story
    ? { date: params.date, story: params.story }
    : { page: params.page, date: params.date, view: params.view === 'for-you' ? params.view : '' };
  const label = story
    ? 'Back to the story'
    : params.page === 'picks'
      ? 'Back to your picks'
      : params.page
        ? 'Back to Library'
        : params.view === 'for-you'
          ? 'Back to For You'
          : editionBack(params.date);
  return (
    <article className="reading-page">
      {backLink(locationFor(back), label)}
      <header className="reading-header">
        <p className="eyebrow">{article.publisher}</p>
        <h1>{article.title}</h1>
      </header>
      {readerExcerpt(article)}
      {status}
    </article>
  );
}

function cachedSources(message, retry) {
  return (
    <>
      <div className="settings-status" role="status">
        {message}{' '}
        {retry ? (
          <button className="action-button" data-action="retry-page">
            Retry settings
          </button>
        ) : (
          ''
        )}
      </div>
      <fieldset className="cached-settings" disabled>
        <legend className="sr-only">Last loaded settings</legend>
        {<SourcesPage settings={lastPreferences} />}
      </fieldset>
    </>
  );
}

function pageStatus(title, content) {
  return (
    <div className="management-page">
      <header className="management-header">
        <h1>{title}</h1>
      </header>
      {content}
    </div>
  );
}

async function render(options = {}) {
  if (!session) return;
  if (!pilot && session.authenticated && pageParams().signin === '1') {
    location.replace('/app?owner=1' + location.hash);
    return;
  }
  window.OpenbandReading?.leave();
  const revision = ++renderRevision;
  pageRequest?.abort();
  readerRequest?.abort();
  dial = null;
  const signedOut = session.enabled && !session.authenticated;
  footerSources.hidden = signedOut;
  if (signedOut) {
    paint(navigation, '');
    paint(utility, null);
    paint(main, <SignInPage message={options.signInMessage} />);
    document.title = 'Sign in · Openband';
    if (options.focus) main.focus({ preventScroll: true });
    if (options.focus || options.restore) window.scrollTo(0, 0);
    return;
  }
  if (pageParams().page === 'sign-in') history.replaceState(history.state, '', '/app');
  const params = pageParams();
  navBar(params);
  const articleId = params.article?.match(/^[0-9]{1,20}$/) ? params.article : '';
  const route = articleId ? 'article' : params.page || (params.story ? 'story' : 'edition');
  const pageNames = {
    picks: 'Your next stories',
    following: 'Followed stories',
    article: 'Article',
    edition: 'Edition',
    saved: 'Saved',
    sources: 'Sources & interests',
    story: 'Story',
  };
  const title = Object.hasOwn(pageNames, route) ? pageNames[route] : pageNames.edition;
  const knownArticle = articles.get(Number(articleId));
  const previousWorkspace = main.querySelector('.personal-workspace');
  if (previousWorkspace) previousWorkspace.inert = true;
  const savedSettings = route === 'sources' && lastPreferences;
  if (
    !(params.view === 'for-you' && previousWorkspace) &&
    (options.focus || options.restore || !main.querySelector('h1') || savedSettings)
  ) {
    const loading =
      route === 'sources' ? (
        <p className="quiet page-loading" role="status">
          Loading your feeds and interests…
        </p>
      ) : (
        <p className="quiet page-loading" role="status">
          Loading…
        </p>
      );
    paint(
      main,
      knownArticle
        ? pendingArticle(knownArticle, params, loading)
        : savedSettings
          ? cachedSources('Checking for updated settings…', false)
          : pageStatus(title, loading),
    );
    document.title = `${title} · Openband`;
    if (options.focus) main.focus({ preventScroll: true });
  }

  const controller = new AbortController();
  pageRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const slowSettings =
    route === 'sources' && !savedSettings
      ? setTimeout(() => {
          if (revision !== renderRevision) return;
          paint(
            main,
            pageStatus(
              title,
              <>
                <p role="status">Your settings are taking longer to load.</p>
                <button className="action-button" data-action="retry-page">
                  Retry settings
                </button>
                {link('Back to today', locationFor(), 'subtle-link')}
              </>,
            ),
          );
        }, 3000)
      : undefined;
  const get = (path) => api(path, undefined, controller.signal);
  const issueQuery = new URLSearchParams();
  if (params.date) issueQuery.set('date', params.date);
  if (pilot && params.view === 'for-you') issueQuery.set('personal', '1');
  const editionPath = issueQuery.size ? 'edition?' + issueQuery : 'edition';
  try {
    let page;
    let displayedArticle;
    const articleView = (article, edition) => (
      <ArticlePage
        article={article}
        edition={edition}
        params={params}
        decisions={decisions}
        readingLog={readingLog}
        readingSize={readingSize}
        pickRating={params.page === 'picks' ? previousPickBatch(params.date)?.rated[article.id] : undefined}
      />
    );
    const personal = params.view === 'for-you' && !params.page && !params.story;
    if (personal) {
      const imported = await importDecisions();
      const data = await get(editionPath);
      if (revision !== renderRevision) return;
      applyEditionDecisions(data.edition, imported);
      const queue = personalQueue(data);
      const resumeKey = storageKey('openband.active.' + queue.day);
      let resume;
      try {
        resume = localStorage.getItem(resumeKey);
      } catch {
        /* Storage is optional. */
      }
      const selected = articleId
        ? queue.items.find((item) => String(item.id) === articleId)
        : queue.unread.find((item) => String(item.id) === resume) || queue.unread[0];
      if (selected) {
        displayedArticle = await get('articles/' + selected.id);
        if (revision !== renderRevision) return;
        params.date = queue.day;
        params.article = String(selected.id);
        history.replaceState(history.state, '', selected.href);
        try {
          localStorage.setItem(resumeKey, params.article);
        } catch {
          /* Storage is optional. */
        }
      } else if (articleId) {
        displayedArticle = await get('articles/' + articleId);
      }
      page = (
        <PersonalWorkspace data={data} queue={queue} selected={selected}>
          {displayedArticle && articleView(displayedArticle, selected ? data.edition : undefined)}
        </PersonalWorkspace>
      );
    } else if (articleId) {
      const [article, issue] = await Promise.all([
        get(`articles/${articleId}`),
        (params.story || params.view === 'for-you') && params.date
          ? get(editionPath).catch(() => null)
          : null,
      ]);
      page = (
        <ReaderLayout edition={issue?.edition} params={params}>
          {articleView(article, issue?.edition)}
        </ReaderLayout>
      );
      displayedArticle = article;
    } else if (params.page === 'picks') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date || ''))
        throw new Error('Open a dated edition to get your picks.');
      const { edition } = await get(editionPath);
      const finished =
        edition &&
        [false, true].some((personal) => {
          const key = editionKey(edition.day, personal);
          const items = personal ? edition.recommendations : edition.stories;
          return (
            items.length &&
            items.every(
              (item) =>
                edition.decisions?.[key]?.[item.id] && Object.hasOwn(edition.ratings?.[key] || {}, item.id),
            )
          );
        });
      if (finished) {
        const batch = await loadPickBatch(params.date, controller.signal);
        page = <PicksPage day={params.date} batch={batch} />;
      } else {
        page = pageStatus(
          'Finish your edition first',
          <>
            <p>Rate each story in your briefing or For you to unlock your next picks.</p>
            {link('Back to the edition', locationFor({ date: params.date }), 'action-button')}
          </>,
        );
      }
    } else if (params.page === 'following') {
      page = (
        <>
          {libraryTabs('following')}
          {<FollowingPage data={await get('following')} />}
        </>
      );
    } else if (params.page === 'saved') {
      page = (
        <>
          {libraryTabs('saved')}
          {<SavedPage items={await get('saved?stories=1')} />}
        </>
      );
    } else if (params.page === 'sources') {
      const settings = await get('preferences');
      if (revision !== renderRevision) return;
      lastPreferences = settings;
      if (!pilot) {
        try {
          sessionStorage.setItem('openband.preferences', JSON.stringify(settings));
        } catch {
          /* Optional storage. */
        }
      }
      page = <SourcesPage settings={settings} />;
    } else {
      const imported = await importDecisions();
      const data = await get(editionPath);
      if (revision !== renderRevision) return;
      applyEditionDecisions(data.edition, imported);
      const story = params.story && data.edition?.stories.find((item) => item.id === Number(params.story));
      if (story) {
        for (const source of story.coverage) remember(source);
        const thread = story.thread_id
          ? await get(`threads/${story.thread_id}?through=${encodeURIComponent(data.edition.day)}`).catch(
              (error) => {
                if (error.status === 401) throw error;
                return null;
              },
            )
          : null;
        if (revision !== renderRevision) return;
        page = <StoryPage decisions={decisions} story={story} edition={data.edition} thread={thread} />;
        if (thread?.following && thread.seen_story_id !== story.id) {
          api(`threads/${thread.id}/seen`, { story_id: story.id }).catch(() =>
            notify('Couldn’t update your story history.'),
          );
        }
      } else if (params.story) {
        page = empty(
          'Story unavailable',
          'This story is not part of the selected edition.',
          link('Back to the edition', locationFor({ date: params.date }), 'primary'),
        );
      } else page = <TodayPage data={data} dial={prepareEdition(data, params)} decisions={decisions} />;
    }
    if (revision !== renderRevision) return;
    if (!personal && (articleId || params.story)) recordOpened(params);
    if (!pilot && route === 'edition') {
      try {
        localStorage.setItem('openband.returning', '1');
      } catch {
        /* Optional storage. */
      }
    }
    paint(main, page);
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
          if (
            canonical &&
            target?.origin === canonical.origin &&
            target.pathname.replace(/\/$/, '') === canonical.pathname.replace(/\/$/, '') &&
            /^(?:read (?:the )?(?:full (?:article|story|review)|more|the rest)|continue reading)[\s…».→]*$/i.test(
              anchor.textContent.trim(),
            )
          ) {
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
      if (revision !== renderRevision) return;
      const focus = options.restore?.focus ? document.getElementById(options.restore.focus) : null;
      if (focus) focus.focus({ preventScroll: true });
      else if (options.focus && main.querySelector('.reading-page') && heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      } else if (options.focus) main.focus({ preventScroll: true });
      const rail = main.querySelector('.queue-list, .reader-lineup ol');
      const selected = rail?.querySelector('[aria-current]');
      if (
        selected &&
        rail.clientHeight &&
        selected.getBoundingClientRect().bottom > rail.getBoundingClientRect().bottom
      ) {
        rail.scrollTop += selected.getBoundingClientRect().bottom - rail.getBoundingClientRect().bottom;
      }
      if (options.restore) window.scrollTo(0, options.restore.scroll || 0);
      if (displayedArticle) window.OpenbandReading?.open(displayedArticle, api, { restore: options.restore });
    });
    if (!params.page && !params.article && !params.story) {
      if (refreshPromise) refreshDisplay('Checking feeds…');
      else if (!options.noRefreshCheck) checkRefresh();
    }
    if (displayedArticle && !displayedArticle.full_text && !displayedArticle.preview)
      loadArticleReader(displayedArticle, revision);
  } catch (error) {
    if (revision !== renderRevision) return;
    const message = controller.signal.aborted ? 'The request took too long.' : error.message;
    if (savedSettings && lastPreferences) {
      paint(main, cachedSources('Showing last loaded settings. Refresh failed.', true));
      return;
    }
    if (route === 'sources') {
      paint(
        main,
        pageStatus(
          title,
          <>
            <p role="alert">Couldn’t load your feeds and interests. {message}</p>
            <button className="action-button" data-action="retry-page">
              Retry settings
            </button>
            {link('Back to today', locationFor(), 'subtle-link')}
          </>,
        ),
      );
      return;
    }
    if (knownArticle) {
      paint(
        main,
        pendingArticle(
          knownArticle,
          params,
          <>
            <p role="alert">Couldn’t load the full article.</p>
            <button className="action-button" data-action="retry-page">
              Retry article
            </button>
          </>,
        ),
      );
      return;
    }
    paint(
      main,
      pageStatus(
        title,
        <div className="empty">
          <h2>Couldn’t load this page</h2>
          <p role="alert">{message}</p>
          <button className="primary" type="button" data-action="retry-page">
            Try again
          </button>
        </div>,
      ),
    );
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

async function loadArticleReader(article, revision) {
  const controller = new AbortController();
  readerRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const path = `articles/${article.id}/reader`;
  let result;
  try {
    result = await api(path, {}, controller.signal);
    for (let retry = 0; retry < 5 && result?.status === 'pending'; retry++) {
      await pause(1250);
      if (revision !== renderRevision || controller.signal.aborted) break;
      result = await api(path, {}, controller.signal);
    }
  } catch {
    result = { status: 'excerpt' };
  } finally {
    clearTimeout(timeout);
    if (readerRequest === controller) readerRequest = null;
  }
  if (revision !== renderRevision) return;

  const view = main.querySelector(`[data-reader="${article.id}"] .reader-view`);
  if (!view) return;
  if (result?.status === 'pending') result = { status: 'excerpt' };
  const content = readerContent(article, result ?? { status: 'excerpt' });
  const status = view.querySelector('[data-reader-status]');
  paint(
    status,
    <>
      {content.label}
      {content.sourceLink && <> · {content.sourceLink}</>}
    </>,
  );
  status.classList.toggle(
    'sr-only',
    result?.status === 'ready' &&
      ['publisher', 'feed'].includes(result.source) &&
      typeof result.html === 'string' &&
      Boolean(result.html.trim()),
  );
  const output = view.querySelector('[data-reader-content]');
  paint(output, content.body);
  if (astronomyPicture(article)) arrangeAstronomyPicture(output.querySelector('.article-body'));
  output.removeAttribute('aria-busy');
  if (result?.status === 'ready')
    view.parentElement.querySelector('[data-action="continue-reader"]')?.remove();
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
      if (
        state.edition === 'published' &&
        !params.page &&
        !params.story &&
        !params.article &&
        (start || !params.date || params.date === state.day)
      ) {
        if (start)
          history.replaceState({ scroll: 0 }, '', locationFor({ date: state.day, view: params.view }));
        await render({ noRefreshCheck: true });
      }
      if (state.edition === 'published') notify('Today’s edition is ready.');
      else if (state.edition === 'existing' && state.errors?.length < state.feeds_checked)
        notify('Feeds refreshed. The published edition keeps its original selection.');
      else if (state.edition === 'empty' || state.errors?.length) {
        const message = state.feeds_checked
          ? 'No new edition. Check feed status in Sources.'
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
    paint(block, readerActions(article));
    if (hadFocus)
      block
        .querySelector('[data-action="archive"]:enabled, a:nth-child(2), a')
        ?.focus({ preventScroll: true });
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
    if (archiveStates.get(article.id)?.status !== 'found')
      archiveStates.set(article.id, { status: 'unavailable' });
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
        const stored = batch?.recommendations.find((item) => item.id === article.id);
        if (stored) {
          stored.saved = saved;
          storePickBatch(params.date, batch);
        }
      }

      if (item && main.querySelector('.receiver')) {
        await render();
        return;
      }
      notify(saved ? 'Saved for later.' : 'Removed from saved articles.');
      if (params.page === 'saved' && !params.article) {
        await render();
        return;
      }
    } else {
      const selected = action === 'like' ? 1 : -1;
      const { rating } = await api(`articles/${article.id}/feedback`, {
        value: article.rating === selected ? 0 : selected,
      });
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
  const workspace = main.querySelector('.personal-workspace');
  if (
    workspace &&
    ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.target.closest('input, textarea, select, summary, dialog, [contenteditable="true"]')
  ) {
    const links = [...workspace.querySelectorAll('.queue-story')].filter(
      (anchor) => !anchor.closest('details:not([open])'),
    );
    const index = links.findIndex((anchor) => anchor.hasAttribute('aria-current'));
    const target = links[index + (event.key === 'ArrowRight' ? 1 : -1)];
    if (index >= 0 && target) {
      event.preventDefault();
      nav(target.getAttribute('href'));
    }
    return;
  }
  if (
    dial?.items.length &&
    ['ArrowRight', 'ArrowLeft'].includes(event.key) &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.target.closest('input, textarea, select, details[open], dialog, [contenteditable="true"]')
  ) {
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
    if (lineupRow && dial)
      history.replaceState(
        { ...history.state, tunedId: dial.items[Number(lineupRow.dataset.lineup)].id },
        '',
      );
    const back = history.state?.back;
    if (anchor.hasAttribute('data-back') && back) {
      const expected = routeQuery(url);
      const prior = routeQuery(back);
      if (
        ['page', 'story', 'article', 'view'].every((key) => prior.get(key) === expected.get(key)) &&
        (!prior.has('date') || prior.get('date') === expected.get('date'))
      ) {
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
        if (
          saved &&
          (!target.has('date') ||
            routeQuery(saved.url).get('date') === target.get('date') ||
            !routeQuery(saved.url).has('date'))
        )
          return nav(saved.url, false, { scroll: saved.scroll, focus: saved.focus, tunedId: saved.tunedId });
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
      const result = await api(`threads/${Number(button.dataset.thread)}/follow`, {
        following: value,
        story_id: Number(button.dataset.story),
      });
      button.setAttribute('aria-pressed', String(result.following));
      button.querySelector('span').textContent = result.following ? 'Following story' : 'Follow story';
      notify(
        result.following
          ? 'Future developments will appear in Library → Followed stories.'
          : 'Story removed from Following.',
      );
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
      await loadArticleReader(articles.get(Number(button.dataset.id)), renderRevision);
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Retry full article';
      }
      return;
    }
    if (action === 'fewer-deals') {
      await api('preferences/deals', { fewer: true });
      notify('Fewer shopping deals in future editions.');
      return;
    }
    if (action === 'finish-personal') {
      recordOpened(pageParams());
      return nav(button.dataset.next);
    }
    if (action === 'more-picks') {
      button.disabled = true;
      const day = pageParams().date;
      const revision = renderRevision;
      try {
        await loadPickBatch(day, pageRequest?.signal, true);
        if (revision === renderRevision) await render({ focus: true });
      } finally {
        button.disabled = false;
      }
      return;
    }
    if (action === 'rate-pick') {
      const { date, article } = pageParams();
      const id = Number(button.dataset.id);
      const rating = Number(button.dataset.rating);
      const group = button.closest('fieldset');
      const revision = renderRevision;
      group.disabled = true;
      try {
        await api(`articles/${id}/feedback`, { value: rating, explicit: true });
        const batch = previousPickBatch(date);
        if (batch) {
          batch.rated[id] = rating;
          storePickBatch(date, batch);
        }
        if (revision === renderRevision) {
          notify('Rating saved.');
          if (article) nav(locationFor({ page: 'picks', date }));
          else await render();
        }
      } finally {
        group.disabled = false;
      }
      return;
    }
    if (action === 'decide') {
      const item = currentItem(button);
      const revision = renderRevision;
      const controls = button
        .closest('.story-reaction, .edition-decisions')
        ?.querySelectorAll('[data-action="decide"]') || [button];
      for (const control of controls) control.disabled = true;
      try {
        const rating = button.dataset.rating === undefined ? undefined : Number(button.dataset.rating);
        if (button.dataset.value && ![-1, 0, 1].includes(rating))
          throw new Error('Choose a rating to finish this story.');
        await decide(item, button.dataset.value, rating);
        if (renderRevision !== revision) return;
        const params = pageParams();
        if (button.dataset.next) return nav(button.dataset.next, true);
        if (params.article || params.story)
          return nav(locationFor({ date: params.date, view: params.view === 'for-you' ? 'for-you' : '' }));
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
      for (const option of menu.querySelectorAll('[data-size]'))
        option.setAttribute('aria-pressed', option === button);
      menu.open = false;
      menu.querySelector('summary').focus();
      try {
        localStorage.setItem(storageKey('daymark.reader.size'), readingSize);
      } catch {
        /* Keep the in-memory choice. */
      }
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
    if (['topic', 'sign-out', 'retry-session', 'save-story', 'decide', 'follow-thread'].includes(action))
      button.disabled = false;
  }
});

document.addEventListener('change', async (event) => {
  const input = event.target;
  if (input.id === 'fewer-deals') {
    input.disabled = true;
    try {
      await api('preferences/deals', { fewer: input.checked });
    } catch (error) {
      input.checked = !input.checked;
      notify(error.message);
    } finally {
      input.disabled = false;
    }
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
      status.textContent =
        error.status === 401
          ? 'Check your email and password and try again.'
          : 'Couldn’t sign in. Try again in a moment.';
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
  document.querySelector('.skip').addEventListener('click', (event) => {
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
