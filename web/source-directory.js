// Public metadata only. Counts and filters describe this one edition.
export function sourceDirectory(root, { sources, meta }, labels, el) {
  const directory = el('section', 'source-directory');
  const header = el('header', 'personal-head');
  const method = el('a', null, 'How ratings work');
  method.href = '#about';
  header.append(el('h1', 'page-title', 'Sources'), method);

  const owners = new Map();
  const countries = new Intl.DisplayNames(['en'], { type: 'region' });
  const rows = sources.map(source => {
    const owner = source.owner.trim();
    if (owner) owners.set(owner, (owners.get(owner) || 0) + 1);
    const country = /^[A-Z]{2}$/.test(source.country)
      ? countries.of(source.country === 'UK' ? 'GB' : source.country) : source.country;
    const search = [source.name, owner, country, source.country].join(' ').toLowerCase();
    return { source, owner, country, search };
  });
  const available = sources.filter(s => s.feeds_ok > 0).length;
  const feeds = sources.reduce((sum, s) => sum + s.feeds, 0);
  const responding = sources.reduce((sum, s) => sum + s.feeds_ok, 0);
  const overview = el('div', 'source-totals');
  for (const [value, label] of [
    [available + ' of ' + sources.length, 'outlets with a working feed'],
    [responding + ' of ' + feeds, 'feeds returned articles'],
    [meta.article_count.toLocaleString('en-US'), 'articles in this edition'],
    [meta.story_count.toLocaleString('en-US'), 'stories with multiple outlets'],
  ]) {
    const stat = el('div');
    stat.append(el('strong', null, value), el('span', null, label));
    overview.append(stat);
  }
  const note = el('p', 'section-note', 'A missing feed can leave a gap in coverage. Ratings are estimates for the whole outlet. Shared ownership alone can’t tell you whether two reports used the same source.');
  const controls = el('div', 'source-controls');
  const query = el('input', 'search');
  query.type = 'search';
  query.placeholder = 'Outlet, owner or country';
  query.setAttribute('aria-label', 'Search outlets, owners or countries');
  controls.append(query);
  const count = el('p', 'source-count');
  count.setAttribute('role', 'status');
  const results = el('div', 'source-results');
  const filters = [
    ['All outlets', () => true],
    ['Feed gaps', ({ source }) => source.feeds_ok < source.feeds],
    ['Shared owners', ({ owner }) => owners.get(owner) > 1],
  ];
  let selected = 0;
  const buttons = filters.map(([label, match], index) => {
    const button = el('button', 'choice', label);
    button.append(el('span', null, ' (' + rows.filter(match).length + ')'));
    button.type = 'button';
    button.onclick = () => { selected = index; render(); };
    controls.append(button);
    return button;
  });

  function render() {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(selected === index)));
    const text = query.value.trim().toLowerCase();
    const matches = rows.filter(row => filters[selected][1](row) && row.search.includes(text));
    matches.sort((a, b) => (selected === 2 && a.owner.localeCompare(b.owner, 'en')) ||
      a.source.name.localeCompare(b.source.name, 'en'));
    results.replaceChildren();
    count.textContent = matches.length + (matches.length === 1 ? ' outlet shown' : ' outlets shown');
    if (!matches.length) {
      const clear = el('button', 'choice', 'Show all outlets');
      clear.type = 'button';
      clear.onclick = () => { query.value = ''; selected = 0; render(); query.focus(); };
      results.append(el('p', null, 'No outlets match these filters.'), clear);
      return;
    }
    for (const { source, owner, country } of matches) {
      const row = el('article', 'source-row');
      const name = el('div');
      name.append(el('h2', null, source.name), el('span', null, country));
      const ownership = el('div');
      ownership.append(el('span', null, 'Listed owner'), el('strong', null, owner || 'Unknown'));
      const ratings = el('div');
      ratings.append(el('span', null, 'Publisher ratings'), el('strong', null,
        (labels[source.lean_slug] || 'Unrated') + ' · ' + source.factuality + ' factuality'));
      const status = el('div', source.feeds_ok < source.feeds ? 'feed-gap' : null);
      const articles = source.article_count;
      const feedStatus = source.feeds === 1 ? (source.feeds_ok ? 'Feed working' : 'Feed unavailable')
        : source.feeds ? source.feeds_ok + ' of ' + source.feeds + ' feeds working' : 'No feed data';
      status.append(el('span', null, articles + (articles === 1 ? ' article' : ' articles')),
        el('strong', null, feedStatus));
      row.append(name, ownership, ratings, status);
      results.append(row);
    }
  }
  query.addEventListener('input', render);
  const leaders = el('details', 'comparison-detail source-leaders');
  leaders.append(el('summary', null, 'Most articles by listed owner'),
    el('p', null, 'Counts cover the full edition, including articles outside the story groups.'));
  for (const [name, total] of meta.top_owners) {
    const line = el('div');
    line.append(el('strong', null, name), el('span', null, total + (total === 1 ? ' article' : ' articles')));
    leaders.append(line);
  }
  directory.append(header, overview, note, leaders, controls, count, results);
  root.replaceChildren(directory);
  render();
}
