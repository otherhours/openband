(() => {
  'use strict';

  const publishers = new Map([
    ['all', 'All publishers'],
    ['wapo', 'Washington Post'],
    ['wsj', 'Wall Street Journal'],
    ['semafor', 'Semafor'],
  ]);
  const dates = new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
  let publisher = 'all';
  let expandedId;
  let showingAll = false;

  const css = `
    .desk {
      --desk-ink: #244239;
      --desk-paper: #eef6f0;
      --desk-rule: #daddd8;
      width: 100%;
      margin: 0 auto;
      padding: 0 0 3rem;
      font-family: Geist, "Helvetica Neue", Arial, sans-serif;
      color: var(--ink, #18231d);
    }
    .desk :is([data-publisher="wapo"], button[value="wapo"]) { --desk-ink: #354686; --desk-paper: #f0effb; }
    .desk :is([data-publisher="wsj"], button[value="wsj"]) { --desk-ink: #1c5a48; --desk-paper: #eef5ee; }
    .desk :is([data-publisher="semafor"], button[value="semafor"]) { --desk-ink: #704819; --desk-paper: #fff2dd; }
    .desk-heading {
      font: 675 clamp(2.75rem, 6vw, 5rem)/.99 Geist, "Helvetica Neue", Arial, sans-serif;
      letter-spacing: -.065em; margin: 0; padding: .15rem 0 clamp(1.35rem, 3vw, 2.2rem);
    }
    .desk-layout { display: grid; grid-template-columns: minmax(12rem, .32fr) minmax(0, 1fr); gap: clamp(2rem, 6vw, 6.5rem); align-items: start; }
    .desk-shelf { border-top: 2px solid var(--ink, #18231d); }
    .desk-publisher-title { color: var(--muted, #566057); font: 650 .76rem/1.4 Geist, Arial, sans-serif; margin: .85rem 0 .6rem; }
    .desk-publishers { display: flex; flex-direction: column; align-items: stretch; }
    .desk-publishers button, .desk-more { font: inherit; color: inherit; background: transparent; border: 0; cursor: pointer; }
    .desk-publishers button {
      display: flex; align-items: center; gap: .6rem; padding: .7rem .6rem; min-height: 44px;
      text-align: left; font-size: .9rem; font-weight: 550; line-height: 1.3; letter-spacing: -.015em;
    }
    .desk-publishers button::before { content: ""; width: 3px; height: 1rem; flex: none; background: var(--desk-ink); opacity: .55; }
    .desk-publishers button[aria-pressed=true] { color: var(--desk-ink); background: var(--desk-paper); font-weight: 720; }
    .desk-publishers button[aria-pressed=true]::before { opacity: 1; }
    .desk-publishers button:hover, .desk-more:hover { text-decoration: underline; text-underline-offset: .24em; }
    .desk-list { min-width: 0; border-top: 2px solid var(--ink, #18231d); }
    .desk-entry { border-bottom: 1px solid var(--desk-rule); }
    .desk-entry[open] { background: var(--desk-paper); }
    .desk-entry summary { position: relative; list-style: none; cursor: pointer; padding: 1.05rem 2.3rem 1.17rem 0; }
    .desk-entry summary::-webkit-details-marker { display: none; }
    .desk-entry summary::after {
      content: ""; position: absolute; right: .45rem; top: calc(50% - .35rem);
      width: .45rem; height: .45rem; border: solid var(--desk-ink); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
    }
    .desk-entry[open] summary { padding: clamp(1.15rem, 3vw, 2.5rem) clamp(2.55rem, 5vw, 4rem) .6rem clamp(1.15rem, 3vw, 2.5rem); }
    .desk-entry[open] summary::after { right: clamp(1.2rem, 2.5vw, 2rem); transform: rotate(225deg); }
    .desk-meta { display: flex; align-items: baseline; flex-wrap: wrap; gap: .35rem .85rem; font-size: .77rem; line-height: 1.5; }
    .desk-source { color: var(--desk-ink); font-weight: 690; }
    .desk-date { color: #525b54; }
    .desk-title {
      display: block; margin-top: .2rem; max-width: 46ch; font: normal clamp(1.35rem, 2.1vw, 1.95rem)/1.16 Georgia, serif;
      letter-spacing: -.035em; text-wrap: pretty; overflow-wrap: break-word;
    }
    .desk-entry[open] .desk-title { max-width: 31ch; font-size: clamp(1.95rem, 3.65vw, 3.45rem); line-height: 1.04; margin-top: .65rem; }
    .desk-entry summary:hover .desk-title { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: .13em; }
    .desk-preview { padding: .12rem clamp(1.15rem, 3vw, 2.5rem) clamp(1.1rem, 2.75vw, 2rem); }
    .desk-preview p { max-width: 60ch; margin: 0 0 .6rem; font: normal clamp(1.05rem, 1.6vw, 1.2rem)/1.48 Georgia, serif; color: #303a34; }
    .desk-link { display: inline-flex; align-items: center; min-height: 44px; gap: .4rem; color: var(--desk-ink); font-weight: 670; font-size: .86rem; text-underline-offset: .22em; }
    .desk-more { width: 100%; min-height: 44px; padding: .85rem 0; font-size: .88rem; font-weight: 650; }
    .desk-empty, .desk-secondary { color: var(--muted, #566057); margin: 1.4rem 0 .75rem; }
    .desk-secondary { font: 650 1rem/1.4 Geist, Arial, sans-serif; }
    .desk :is(button, a, summary):focus-visible { outline: 2px solid var(--desk-ink); outline-offset: 2px; }
    @media (max-width: 760px) {
      .desk-layout { display: block; }
      .desk-shelf { border: 0; }
      .desk-publisher-title { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .desk-publishers { display: flex; flex-direction: row; flex-wrap: wrap; margin: 0 0 .9rem; gap: .15rem .4rem; }
      .desk-publishers button { gap: .35rem; padding: .45rem .6rem; font-size: .8rem; min-height: 44px; }
      .desk-entry summary { padding-block: .95rem 1.05rem; }
    }
    @media (max-width: 390px) {
      .desk-publishers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function entry(article, open) {
    const details = node('details', 'desk-entry');
    details.dataset.publisher = article.source_id;
    details.setAttribute('name', 'openband-desk-preview');
    const summary = node('summary');
    const meta = node('span', 'desk-meta');
    meta.append(node('span', 'desk-source', article.source));
    if (article.published && Number.isFinite(Date.parse(article.published))) {
      const date = node('time', 'desk-date', dates.format(new Date(article.published)));
      date.dateTime = article.published;
      meta.append(date);
    }
    summary.append(meta, node('span', 'desk-title', article.title));

    const preview = node('div', 'desk-preview');
    if (article.excerpt) preview.append(node('p', '', article.excerpt));
    const link = node('a', 'desk-link', `Read at ${publishers.get(article.source_id)}`);
    link.href = article.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const arrow = node('span', '', '↗');
    arrow.setAttribute('aria-hidden', 'true');
    link.append(arrow);
    preview.append(link);
    details.append(summary, preview);
    details.open = open;
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) expandedId = article.id;
      else if (expandedId === article.id) expandedId = null;
    });
    return details;
  }

  function mount(root, {reads = []} = {}) {
    if (!document.getElementById('reading-desk-style')) {
      const style = node('style', '', css);
      style.id = 'reading-desk-style';
      document.head.append(style);
    }
    const desk = node('section', 'desk');
    desk.append(node('h1', 'desk-heading', 'Deep reads'));
    const layout = node('div', 'desk-layout');
    const shelf = node('div', 'desk-shelf');
    const shelfTitle = node('h2', 'desk-publisher-title', 'Publishers');
    const filters = node('div', 'desk-publishers');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filter by publisher');
    shelf.append(shelfTitle, filters);
    const list = node('div', 'desk-list');
    layout.append(shelf, list);
    desk.append(layout);
    root.replaceChildren(desk);

    function render() {
      for (const button of filters.children) {
        button.setAttribute('aria-pressed', String(button.value === publisher));
      }
      const counts = new Map();
      const visible = [];
      const remaining = [];
      for (const article of reads) {
        if (publisher !== 'all' && article.source_id !== publisher) continue;
        const count = counts.get(article.source_id) || 0;
        counts.set(article.source_id, count + 1);
        if (showingAll || count < (publisher === 'all' ? 2 : 5)) visible.push(article);
        else remaining.push(article);
      }
      list.replaceChildren();
      if (!visible.length) {
        const source = publisher === 'all' ? 'these publishers' : publishers.get(publisher);
        list.append(node('p', 'desk-empty', `This edition has no articles from ${source}.`));
        return;
      }
      if (expandedId !== null && !visible.some(a => a.id === expandedId)) expandedId = visible[0].id;
      for (const article of visible) list.append(entry(article, article.id === expandedId));
      if (!remaining.length) return;
      const more = node('button', 'desk-more', 'More articles');
      more.type = 'button';
      more.addEventListener('click', () => {
        showingAll = true;
        const heading = node('h2', 'desk-secondary', 'More from this edition');
        heading.tabIndex = -1;
        more.replaceWith(heading);
        for (const article of remaining) list.append(entry(article, false));
        heading.focus();
      });
      list.append(more);
    }

    for (const [id, name] of publishers) {
      const button = node('button', '', name);
      button.type = 'button';
      button.value = id;
      button.addEventListener('click', () => {
        if (publisher === id) return;
        publisher = id;
        expandedId = undefined;
        showingAll = false;
        render();
      });
      filters.append(button);
    }
    render();
  }

  window.OpenbandDesk = {mount};
})();
