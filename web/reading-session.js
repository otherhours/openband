/* Preserve a paragraph across changes in type size, viewport and device. */
(() => {
  const clamp = value => Math.max(0, Math.min(1, value));
  const route = () => location.pathname + location.search + (window.OpenbandOffline ? location.hash : '');
  const readingLine = () => Math.min(120, Math.round(innerHeight * 0.16));
  let current;
  let evidence;

  function positionOf(entry) {
    const body = entry.body;
    if (!entry.ready || !body?.isConnected || !entry.blocks.length) return null;
    const bounds = body.getBoundingClientRect();
    const line = readingLine();
    if (bounds.height < 1) return null;
    if (bounds.top > line) return { position: 0, paragraph: 0, offset: 0, updated_at: new Date().toISOString() };
    const index = entry.blocks.findIndex(block => block.getBoundingClientRect().bottom > line);
    const paragraph = index < 0 ? entry.blocks.length - 1 : index;
    const rect = entry.blocks[paragraph].getBoundingClientRect();
    return {
      position: clamp((line - bounds.top) / bounds.height), paragraph,
      offset: clamp((line - rect.top) / Math.max(rect.height, 1)),
      updated_at: new Date().toISOString(),
    };
  }

  function newest(local, remote) {
    if (!local) return remote;
    if (!remote) return local;
    return Date.parse(local.updated_at) > Date.parse(remote.updated_at) ? local : remote;
  }

  function localPosition(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      if (value && Number.isFinite(value.position) && Number.isFinite(Date.parse(value.updated_at))) return value;
    } catch { /* Reading still works when storage is unavailable. */ }
    return null;
  }

  function sync(entry, point) {
    if (!point || entry.sent === point.updated_at) return;
    entry.sent = point.updated_at;
    entry.api(`articles/${entry.id}/progress`, point).catch(() => {
      if (entry.sent === point.updated_at) entry.sent = null;
    });
  }

  function save(entry) {
    clearTimeout(entry.timer);
    if (!entry.dirty || evidence) return;
    entry.dirty = false;
    const point = positionOf(entry);
    if (!point) return;
    const previous = entry.saved;
    if (previous && previous.paragraph === point.paragraph && Math.abs(previous.offset - point.offset) < 0.001 &&
        Math.abs(previous.position - point.position) < 0.001) return;
    entry.saved = point;
    try { localStorage.setItem(entry.key, JSON.stringify(point)); } catch { /* Sync can still succeed. */ }
    if (route() === entry.route) history.replaceState({ ...history.state, readingPoint: point }, '');
    sync(entry, point);
  }

  function contentReady(ready = true) {
    const entry = current;
    if (!entry || !ready) return;
    const body = document.querySelector('[data-reader-content] .article-body');
    if (!body) return;
    entry.body = body;
    entry.blocks = [...body.querySelectorAll('p, h2, h3, h4, li, figcaption, pre')].filter(el =>
      el.textContent.trim() && !el.querySelector('p, li, pre'));
    if (!entry.blocks.length) return;
    entry.ready = true;
    const point = entry.restore ? entry.restore.readingPoint : entry.saved;
    if (entry.restored || entry.interacted) return;
    entry.restored = true;
    if (!point || point.position <= 0) {
      if (entry.restore?.scroll > 0) window.scrollTo(0, entry.restore.scroll);
      return;
    }
    const block = Number.isInteger(point.paragraph) ? entry.blocks[point.paragraph] : null;
    const rect = (block || body).getBoundingClientRect();
    const fraction = block && Number.isFinite(point.offset) ? point.offset : point.position;
    window.scrollTo(0, window.scrollY + rect.top + rect.height * clamp(fraction) - readingLine());
  }

  function open(article, api, { restore } = {}) {
    leave();
    const pilot = window.OpenbandPilot?.active?.() ?? false;
    const key = `openband.${pilot ? 'pilot.' : ''}article-position.${article.id}`;
    const local = localPosition(key);
    const remote = article.reading_position || (article.position > 0 ? {position: article.position} : null);
    const saved = newest(local, remote?.updated_at ? remote : null) || remote;
    current = { id: article.id, api, route: route(), key, saved, restore, sent: remote?.updated_at };
    if (local && saved === local) sync(current, local);
    if (article.full_text || (!article.preview && document.querySelector('[data-reader-content]:not([aria-busy]) .article-body'))) contentReady();
  }

  function leave() {
    if (current) save(current);
    current = null;
  }

  // A publisher document stays alongside its citing paragraph. Limit PDF frames to supported origins.
  const documentPublishers = new Map([
    ['https://assets.science.nasa.gov', 'NASA'], ['https://www.nasa.gov', 'NASA'],
    ['https://www.govinfo.gov', 'GovInfo'], ['https://pubs.usgs.gov', 'U.S. Geological Survey'],
    ['https://assets.publishing.service.gov.uk', 'GOV.UK'],
  ]);
  function documentURL(href) {
    try {
      const url = new URL(href, location.href);
      const isCompanion = (url.origin === location.origin && url.pathname === '/pilot-dart-field-guide.pdf') ||
        url.href.split('#')[0] === window.OpenbandOffline?.guide;
      const isOriginal = url.protocol === 'https:' && url.origin !== location.origin && /\.pdf$/i.test(url.pathname);
      if ((!isCompanion && !isOriginal) || url.username || url.password) return null;
      const page = new URLSearchParams(url.hash.slice(1)).get('page');
      url.hash = /^\d{1,5}$/.test(page || '') && Number(page) > 0 ? `page=${Number(page)}` : '';
      return url;
    } catch { return null; }
  }

  function closeEvidence() {
    if (!evidence) return;
    const { dialog, anchor } = evidence;
    evidence = null;
    dialog.close();
    dialog.remove();
    document.documentElement.classList.remove('evidence-open');
    if (anchor?.isConnected) anchor.focus({ preventScroll: true });
  }

  function showEvidence(anchor, url, addHistory) {
    if (current) save(current);
    closeEvidence();
    const dialog = document.createElement('dialog');
    dialog.className = 'evidence-viewer';
    dialog.setAttribute('aria-labelledby', 'evidence-title');
    dialog.innerHTML = '<header><div><span class="eyebrow"></span><h2 id="evidence-title"></h2></div><button type="button" class="action-button" autofocus>Back to reading</button></header><footer><a target="_blank" rel="noopener noreferrer">Open original PDF ↗</a></footer>';
    const label = (anchor?.getAttribute('aria-label') || anchor?.textContent || 'Source document').trim().slice(0, 180) || 'Source document';
    dialog.querySelector('h2').textContent = label;
    const publisher = documentPublishers.get(url.origin);
    const isCompanion = url.origin === location.origin || url.href.split('#')[0] === window.OpenbandOffline?.guide;
    const credit = isCompanion ? 'Openband · Field guide' : `${publisher || url.hostname} · Source document`;
    dialog.querySelector('.eyebrow').textContent = credit + (url.hash ? ` · Page ${url.hash.slice(6)}` : '');
    dialog.querySelector('a').href = url.href;
    if ((publisher || isCompanion) && navigator.pdfViewerEnabled !== false) {
      const frame = document.createElement('iframe');
      frame.title = label;
      frame.referrerPolicy = 'no-referrer';
      frame.src = url.href;
      dialog.querySelector('footer').before(frame);
    } else {
      const note = document.createElement('p');
      note.textContent = publisher || isCompanion ? 'Your browser opens this document in its PDF reader.' : 'This document is available from the publisher.';
      dialog.querySelector('footer').before(note);
    }
    const back = () => history.state?.sourceDocument === url.href ? history.back() : closeEvidence();
    dialog.querySelector('button').addEventListener('click', back);
    dialog.addEventListener('cancel', event => { event.preventDefault(); back(); });
    if (addHistory) history.pushState({ ...history.state, sourceDocument: url.href }, '', location.href);
    evidence = { dialog, anchor, route: route() };
    document.body.append(dialog);
    document.documentElement.classList.add('evidence-open');
    dialog.showModal();
  }

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('#main a[href]');
    const url = anchor && documentURL(anchor.href);
    if (!url) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showEvidence(anchor, url, true);
  });
  window.addEventListener('popstate', event => {
    const sameRoute = evidence?.route === route();
    if (evidence) closeEvidence();
    if (sameRoute) { event.stopImmediatePropagation(); return; }
    const url = event.state?.sourceDocument && documentURL(event.state.sourceDocument);
    if (!url) return;
    const anchor = [...document.querySelectorAll('#main a[href]')].find(link => documentURL(link.href)?.href === url.href);
    if (anchor) { event.stopImmediatePropagation(); showEvidence(anchor, url, false); }
  });
  function markInteraction(event) {
    if (current && !evidence && (event.type !== 'keydown' || [' ', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key))) current.interacted = true;
  }
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, markInteraction, { passive: true });
  window.addEventListener('scroll', () => {
    const entry = current;
    if (!entry?.ready || !entry.interacted || evidence) return;
    entry.dirty = true;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => save(entry), 550);
  }, { passive: true });
  window.addEventListener('pagehide', () => { if (current) save(current); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && current) save(current); });
  window.addEventListener('online', () => { if (current?.saved?.updated_at) sync(current, current.saved); });
  window.OpenbandReading = { open, leave, contentReady };
})();
