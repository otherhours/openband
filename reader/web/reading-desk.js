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
    const openReader = node('a', 'desk-open', 'Open in reader');
    openReader.href = '#read/' + encodeURIComponent(article.id);
    if (window.OpenbandLocal) {
      link.addEventListener('click', () => window.OpenbandLocal.signal(article, { opened: true }));
    } else preview.append(openReader);
    preview.append(window.OpenbandSaves.button(article), link);
    if (window.OpenbandLocal) preview.append(window.OpenbandLocal.feedback(article));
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
    // Hosted reads also contains individual links for personal discovery.
    if (window.OpenbandLocal) reads = reads.filter(article => publishers.has(article.source_id));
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
