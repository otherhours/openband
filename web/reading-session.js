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
      const isOriginal = url.protocol === 'https:' && url.origin !== location.origin && url.pathname.toLowerCase().endsWith('.pdf');
      if ((!isCompanion && !isOriginal) || url.username || url.password) return null;
      const page = new URLSearchParams(url.hash.slice(1)).get('page');
      url.hash = page?.match(/^[0-9]{1,5}$/) && Number(page) > 0 ? `page=${Number(page)}` : '';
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

  // A vector transcription of the bundled single-page guide, for browsers without a PDF viewer.
  function fieldGuidePage() {
    const page = document.createElement('figure');
    page.className = 'evidence-page';
    page.tabIndex = 0;
    page.setAttribute('aria-label', 'Field guide, page 1');
    page.innerHTML = `<svg viewBox="0 0 405 525" role="img" aria-labelledby="guide-title guide-description" xmlns="http://www.w3.org/2000/svg" font-family="Arial, sans-serif" fill="#1c3028">
      <title id="guide-title">Timing a moonlet</title>
      <desc id="guide-description">Openband field notes, September 27, 2022. DART approaches Dimorphos, about 160 metres across, which orbits Didymos, about 780 metres across. A schematic light curve shows the pair’s combined brightness dipping at two successive passages. The time between dips of the same kind marks one orbit. Comparing the interval before and after impact reveals a change in the orbital period. The geometry and timing illustrations are based on pages 10 and 13 of NASA’s November 2021 planetary defense briefing.</desc>
      <rect width="405" height="525" fill="#f7f4e6"/>
      <text x="24" y="27" font-size="9.75" font-weight="bold" letter-spacing="1.5">OPENBAND</text>
      <text x="381" y="27" text-anchor="end" font-size="7.5" letter-spacing=".75">FIELD NOTES / 27 SEP 2022</text>
      <path d="M24 36.75 H381" stroke="#53654c" stroke-width=".75"/>
      <text x="22.5" y="78.75" font-family="Georgia, serif" font-size="34.5">Timing a moonlet</text>
      <text x="24.75" y="100.5" font-size="10.5">The camera’s last frame confirms the hit. A second clock
        <tspan x="24.75" dy="15">on Earth can tell whether Dimorphos changed its orbit.</tspan></text>
      <rect x="24" y="134.25" width="357" height="142.5" rx="2.25" fill="#20382e"/>
      <text x="35.25" y="148.5" fill="#cfdaac" font-size="6.75" letter-spacing=".75">THE TARGET SYSTEM / SCHEMATIC VIEW</text>
      <ellipse cx="225" cy="207" rx="107.25" ry="32.25" fill="none" stroke="#77927f" stroke-width=".75" stroke-dasharray="2.25 3"/>
      <circle cx="225" cy="207" r="25.5" fill="#95a28d"/>
      <circle cx="117.75" cy="207" r="5.25" fill="#f0d05d"/>
      <path d="M41.25 234 101.25 213 M94.5 211.5 101.25 213 97.5 218.25" fill="none" stroke="#eed065" stroke-width="1.5"/>
      <text x="36" y="246.75" fill="#ead475" font-size="8.25">DART approach</text>
      <path d="M117 198 108.75 173.25 H64.5 M242.25 187.5 258 167.25 H292.5" fill="none" stroke="#c7d1b7" stroke-width=".75"/>
      <g fill="#f7f4e6" font-size="9"><text x="49.5" y="168">Dimorphos</text><text x="262.5" y="162.75">Didymos</text></g>
      <text x="36.75" y="263.25" fill="#d6dfcc" font-size="7.5">Approximate diameters: Dimorphos 160 m / Didymos 780 m</text>
      <text x="24" y="305.25" font-family="Georgia, serif" font-size="17.25">Use the return of a shadow</text>
      <text x="24" y="323.25" font-size="9.75">The pair’s combined brightness dips during some passages.
        <tspan x="24" dy="15">Time the interval between repeated events of the same kind.</tspan></text>
      <rect x="24" y="351.75" width="357" height="70.5" fill="#e9ead8"/>
      <path d="M39 368.25 H69 C75.75 368.25 77.25 393.75 88.5 393.75 S101.25 368.25 108 368.25 H252 C258.75 368.25 260.25 393.75 271.5 393.75 S284.25 368.25 291 368.25 H365.25" fill="none" stroke="#355941" stroke-width="1.875"/>
      <path d="M88.5 400.5 V410.25 M88.5 406.5 H271.5 M271.5 400.5 V410.25" fill="none" stroke="#657555" stroke-width=".75"/>
      <rect x="144.75" y="398.25" width="71.25" height="16.5" fill="#e9ead8"/>
      <text x="160" y="409.5" fill="#36563d" font-size="7.5">ONE ORBIT</text>
      <text x="24" y="439.5" font-size="9">Compare the interval before and after impact. The curve above
        <tspan x="24" dy="13.5">illustrates timing only. Its depth and shape are schematic.</tspan></text>
      <path d="M24 468.75 H381" stroke="#9da58b" stroke-width=".75"/>
      <text x="24" y="485.25" font-size="7.5"><tspan font-weight="bold">Openband illustration, based on NASA’s November 2021 planetary defense briefing.</tspan>
        <tspan x="24" dy="12.75">Pages 10 and 13 show the mission geometry and the light-curve measurement.</tspan>
        <tspan x="24" dy="12.75">The September 27 edition links to the original briefing.</tspan></text>
    </svg>`;
    return page;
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
    } else if (isCompanion) {
      dialog.querySelector('footer').before(fieldGuidePage());
    } else {
      const note = document.createElement('p');
      note.textContent = publisher ? 'Your browser opens this document in its PDF reader.' : 'This document is available from the publisher.';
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
