import { newsItems, normalize, orderRows, parseRule, subjects, suggestions, validRules } from './filters.js';

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function button(text, action) {
  const control = node('button', text, 'choice');
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}
function link(text, href) {
  const anchor = node('a', text);
  anchor.href = href;
  return anchor;
}
function input(type, label) {
  const field = node('input');
  field.type = type;
  field.setAttribute('aria-label', label);
  field.autocomplete = 'off';
  field.spellcheck = false;
  return field;
}
function select(label, entries) {
  const control = node('select');
  control.setAttribute('aria-label', label);
  for (const [value, text] of entries) control.add(new Option(text, value));
  return control;
}
const itemDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function personalize(local) {
  const rules = () => local.get('filters') || [];
  let refreshEdition = () => {};
  let updatePreview = () => {};

  function headline(item) {
    if (item.articles) return link(item.title, '#story/' + encodeURIComponent(item.id));
    const target = item.channel_id ? 'https://www.youtube.com/watch?v=' + item.videoId : item.url;
    const anchor = link(item.title, target);
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.addEventListener('click', () => local.opened(item));
    return anchor;
  }

  // A rule is always a draft until the user confirms it. The rendered scope
  // describes exactly what will persist, even when the item itself disappears.
  function feedback(item, refresh) {
    if (!local.enabled()) return document.createDocumentFragment();
    const details = node('details', '', 'tune');
    const summary = node('summary', 'Does this matter to me?');
    details.append(summary);
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      const row = local.describe(item);
      const options = node('div', '', 'scope-options');
      const controls = [];
      const hiddenKey = 'hidden:' + item.id;
      const current = local.filterMedia([item])[0];
      const note = node('p', current.excluded ? 'Already excluded by ' + current.reasons.join(' · ') :
        'Hide just this ' + row.kind + ' or choose what to exclude from future editions.');
      const status = node('div', '', 'filter-status');
      status.setAttribute('role', 'status');
      const phrase = input('text', 'Another name or phrase');
      phrase.placeholder = 'Another name or phrase';
      phrase.maxLength = 120;
      const choices = () => {
        const next = controls.filter(c => c.checked).map(c => c.value);
        if (phrase.value.trim()) next.push('Hide "' + phrase.value.trim() + '"');
        return next;
      };
      const update = () => {
        const count = choices().length;
        apply.textContent = count ? 'Apply ' + count + (count === 1 ? ' filter' : ' filters') : 'No, hide this ' + row.kind;
        apply.disabled = !count && Boolean(local.get(hiddenKey));
      };
      const apply = button('', async () => {
        const next = choices();
        const added = next.filter(rule => !rules().includes(rule));
        const all = [...new Set([...rules(), ...next])];
        if (phrase.value.includes('"') || !validRules(all)) {
          status.textContent = 'Use a name without quotation marks. You can keep up to 500 filters.';
          return;
        }
        if (next.length && !added.length) {
          status.textContent = 'These filters are already active.';
          return;
        }
        const itemOnly = !next.length;
        apply.disabled = true;
        if (itemOnly) await local.set(hiddenKey, local.identity(item));
        else await local.set('filters', all);
        const undo = () => itemOnly ? local.set(hiddenKey, undefined) :
          local.set('filters', rules().filter(rule => !added.includes(rule)));
        const message = itemOnly ? 'Hidden · ' + item.title : 'Applied · ' + added.join(' · ');
        if (refresh) return refresh(message, undo);
        const reverse = button('Undo', async () => {
          await undo();
          details.open = false;
          summary.focus();
        });
        status.append(message, ' ', reverse);
        options.replaceChildren();
        phrase.remove();
        apply.remove();
        note.textContent = 'Updated My edition and Watch. The shared edition stays available.';
        reverse.focus();
      });
      for (const option of suggestions(row)) {
        const label = node('label');
        const box = input('checkbox', option.label);
        box.value = option.rule;
        box.disabled = rules().includes(option.rule);
        box.addEventListener('change', update);
        label.append(box, node('span', option.label), node('small', box.disabled ? 'Already filtered' : option.kind));
        options.append(label);
        controls.push(box);
      }
      const keep = button('Keep it', () => { details.open = false; summary.focus(); });
      const actions = node('div', '', 'filter-actions');
      actions.append(apply, keep, link('Manage filters', '#personalization'));
      phrase.addEventListener('input', update);
      update();
      details.replaceChildren(summary, note, options, phrase, actions, status);
    });
    return details;
  }

  function notice(message, undo, render) {
    const note = node('div', '', 'filter-status');
    note.setAttribute('role', 'status');
    if (message) note.append(message, ' ', button('Undo', async () => { await undo(); render(); }));
    return note;
  }

  function omissions(rows, name, refresh) {
    const details = node('details', '', 'selection-audit');
    if (!rows.length) return document.createDocumentFragment();
    const query = input('search', 'Search hidden items');
    query.placeholder = 'Search titles and filters';
    const results = node('ol');
    let limit = 20;
    const more = button('Show more', () => { limit += 20; render(); });
    function render() {
      const text = normalize(query.value);
      const matches = rows.filter(r => r.search.includes(text) || normalize(r.reasons.join(' ')).includes(text));
      results.replaceChildren();
      for (const row of matches.slice(0, limit)) {
        const li = node('li');
        li.append(headline(row.item), node('span', row.reasons.join(' · ')));
        if (row.supplied.size) li.append(node('small', 'Feed labels · ' + [...row.supplied].join(', ')));
        if (local.get('hidden:' + row.item.id)) {
          li.append(button('Restore item', async () => {
            await local.set('hidden:' + row.item.id, undefined);
            refresh();
          }));
        }
        results.append(li);
      }
      if (!matches.length) results.append(node('li', 'No items match your search.'));
      more.hidden = matches.length <= limit;
    }
    details.append(node('summary', name + ' (' + rows.length + ')'), link('Manage filters', '#personalization'), query, results, more);
    details.addEventListener('toggle', () => { if (details.open) render(); });
    query.addEventListener('input', () => { limit = 20; render(); });
    return details;
  }

  function myEdition(root, edition) {
    const section = node('section', '', 'personal my-edition');
    const header = node('header', '', 'personal-head');
    const title = node('h1', 'My edition', 'page-title');
    header.append(title, link('Manage filters', '#personalization'));
    const controls = node('div', '', 'edition-tools');
    const query = input('search', 'Search my edition');
    query.placeholder = 'Search headlines, outlets and topics';
    const order = select('Sort my edition', [['date', 'Newest first'], ['coverage', 'Most outlets first']]);
    order.value = local.get('editionSort') || 'date';
    const mode = select('Filter view', [['filtered', 'My filters'], ['hidden', 'Filtered out'], ['all', 'All items']]);
    const type = select('Content type', [['all', 'All news'], ['story', 'Grouped stories'], ['article', 'Individual articles']]);
    controls.append(query, type, order, mode);
    const info = node('p', '', 'edition-count');
    info.setAttribute('role', 'status');
    const list = node('div', '', 'edition-list');
    const banner = node('div');
    const pager = node('nav', '', 'edition-pages');
    pager.setAttribute('aria-label', 'My edition pages');
    section.append(header, controls, info, banner, list, pager);
    root.replaceChildren(section);
    const items = newsItems(edition);
    const size = 25;
    let page = 0, rows;
    function render(resetPage = false) {
      if (resetPage) page = 0;
      const text = normalize(query.value);
      const matches = rows.filter(row => (mode.value === 'all' || row.excluded === (mode.value === 'hidden')) &&
        (type.value === 'all' || type.value === row.kind) && row.search.includes(text));
      const total = matches.length;
      const hidden = rows.filter(r => r.excluded).length;
      const last = Math.max(0, Math.ceil(total / size) - 1);
      page = Math.min(page, last);
      const start = page * size;
      const range = total ? (start + 1) + '–' + Math.min(total, start + size) + ' of ' + total : '0 items';
      info.textContent = range + ' · ' + (local.enabled() ? hidden + ' filtered out of ' + rows.length : 'Filters paused');
      list.replaceChildren();
      if (!total) list.append(node('p', mode.value === 'hidden' && !hidden ? 'Nothing is filtered out.' :
        'No matching items. Try All items or change your search.', 'empty'));
      for (const row of matches.slice(start, start + size)) {
        const { item, date, source } = row;
        const article = node('article', '', 'edition-entry');
        const meta = node('div', '', 'edition-meta');
        const count = item.outlet_count;
        meta.append(node('strong', source), node('span', count ? count + ' outlets' : 'Individual article'));
        if (Number.isFinite(date)) meta.append(node('time', itemDate.format(date)));
        const heading = node('h2');
        heading.append(headline(item));
        const tools = node('div', '', 'edition-actions');
        tools.append(window.OpenbandSaves.button(item));
        if (row.excluded) {
          const why = node('div', '', 'exclusion');
          why.append(node('p', row.reasons.join(' · ')));
          if (row.supplied.size) why.append(node('small', 'Feed labels · ' + [...row.supplied].join(', ')));
          const key = 'hidden:' + item.id;
          if (local.get(key)) {
            tools.append(button('Restore item', async () => {
              const hidden = local.get(key);
              await local.set(key, undefined);
              refresh('Individual exclusion removed.', () => local.set(key, hidden));
            }));
          }
          article.append(why);
        }
        article.prepend(meta, heading);
        article.append(tools, feedback(item, refresh));
        list.append(article);
      }
      const turn = step => {
        page += step;
        render();
        list.querySelector('h2 a')?.focus();
      };
      const previous = button('Previous page', () => turn(-1));
      const next = button('Next page', () => turn(1));
      previous.disabled = page === 0;
      next.disabled = page === last;
      pager.replaceChildren(previous, 'Page ' + (page + 1) + ' of ' + (last + 1), next);
      pager.hidden = !last;
    }
    function refresh(message, undo) {
      if (!section.isConnected) return;
      rows = orderRows(local.filterMedia(items), order.value);
      banner.replaceChildren(notice(message, undo, refresh));
      render();
      if (message) banner.querySelector('button')?.focus();
    }
    refreshEdition = () => refresh();
    order.addEventListener('change', () => { local.set('editionSort', order.value); page = 0; refresh(); });
    type.addEventListener('change', () => render(true));
    mode.addEventListener('change', () => render(true));
    query.addEventListener('input', () => render(true));
    refresh();
  }

  function ruleEditor(edition) {
    const block = node('section', '', 'rule-editor');
    const form = node('form');
    const field = input('text', 'Filter rule');
    field.maxLength = 240;
    field.placeholder = 'Hide Prime Energy OR Logan Paul';
    const preview = node('div', '', 'rule-preview');
    preview.setAttribute('role', 'status');
    const status = node('p');
    status.setAttribute('role', 'status');
    const submit = node('button', 'Add filter', 'choice');
    submit.type = 'submit';
    const list = node('ul');
    let editing;
    let news = edition && newsItems(edition).map(local.describe);
    let videos;
    const browser = node('details', '', 'filter-browser');
    const search = input('search', 'Search filter options');
    search.placeholder = 'Find a subject, publisher or creator';
    const options = node('div', '', 'filter-options');
    const more = button('Show more options', () => { limit += 12; browse(); });
    let limit = 12;
    function browse() {
      if (!browser.open) return;
      const counts = new Map(subjects.map(name => ['topic "' + name + '"', 0]));
      const count = (scope, name) => {
        if (!name || /[";\n]/.test(name) || name.length > 120) return;
        const key = scope + ' "' + name + '"';
        counts.set(key, (counts.get(key) || 0) + 1);
      };
      for (const row of [...(news || []), ...(videos || [])]) {
        for (const label of row.labels) count('topic', label);
        count(row.kind === 'video' ? 'creator' : 'publisher', row.source);
      }
      const query = normalize(search.value);
      const matches = [...counts.keys()].filter(key => normalize(key).includes(query));
      options.replaceChildren();
      for (const key of matches.slice(0, limit)) {
        const [scope, name] = key.split('"');
        const pick = button(name, () => {
          field.value = 'Hide ' + key;
          describe();
          browser.open = false;
          field.focus();
        });
        pick.append(node('small', scope + '· ' + counts.get(key)));
        options.append(pick);
      }
      if (!matches.length) options.append(node('p', 'No listed matches. You can still type a name in the filter above.'));
      more.hidden = matches.length <= limit;
    }
    browser.append(node('summary', 'Browse subjects, publishers and creators'),
      node('p', 'Choose one to preview. Counts include all loaded items before filtering.'), search, options, more);
    browser.addEventListener('toggle', browse);
    search.addEventListener('input', () => { limit = 12; browse(); });
    function describe() {
      const rule = parseRule(field.value);
      submit.disabled = !rule;
      preview.replaceChildren();
      if (!field.value.trim()) return;
      if (!rule) {
        preview.textContent = 'Start with “Hide” and add a subject. Check that each condition has a value.';
        return;
      }
      preview.append(node('strong', rule.label));
      const now = Date.now();
      const matches = rows => rows?.filter(row => rule.matches(row, now));
      const articles = matches(news), uploads = matches(videos);
      const scope = [articles && articles.length + ' in news', uploads && uploads.length + ' in Watch'].filter(Boolean);
      if (scope.length) {
        preview.append(node('span', 'Matches before other filters · ' + scope.join(' · ')));
        for (const row of [...(articles || []), ...(uploads || [])].slice(0, 3)) preview.append(node('span', row.item.title));
      }
    }
    function start(rule = '') {
      editing = rule;
      field.value = rule;
      submit.textContent = rule ? 'Save changes' : 'Add filter';
      cancel.hidden = !rule;
      describe();
      field.focus();
    }
    const cancel = button('Cancel', () => start());
    cancel.hidden = true;
    function render() {
      list.replaceChildren();
      for (const rule of rules()) {
        const row = node('li');
        const edit = button('Edit', () => start(rule));
        const remove = button('Remove', async () => {
          await local.set('filters', rules().filter(saved => saved !== rule));
          if (rule === editing) start();
          render();
          field.focus();
          status.textContent = 'Removed · ' + rule;
        });
        edit.setAttribute('aria-label', 'Edit ' + rule);
        remove.setAttribute('aria-label', 'Remove ' + rule);
        row.append(node('span', rule), edit, remove);
        list.append(row);
      }
    }
    field.addEventListener('input', () => { status.textContent = ''; describe(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const text = field.value.trim();
      const current = rules();
      if (!parseRule(text)) return;
      if (editing && !current.includes(editing)) {
        status.textContent = 'This filter has changed. Review the list and try again.';
        start();
        render();
        return;
      }
      const next = [...new Set(editing ? current.map(rule => rule === editing ? text : rule) : [...current, text])];
      if (!validRules(next)) {
        status.textContent = 'Remove a filter first. You can keep 500 filters.';
        return;
      }
      await local.set('filters', next);
      render();
      start();
      status.textContent = 'Saved · ' + text;
    });
    const examples = node('details');
    examples.append(node('summary', 'Examples and matching rules'),
      node('p', 'Choose an example to edit. Combine subjects with AND, OR, NOT and parentheses. Quote a name containing those words. An exception affects only its own filter.'));
    const samples = node('div', '', 'rule-examples');
    for (const text of ['Hide Prime Energy OR Logan Paul', 'Hide sports unless tennis',
      'Hide (cryptocurrency AND price speculation) OR celebrity gossip',
      'Hide influencer drama', 'Hide local news unless New York', 'Hide reaction videos',
      'Hide publisher Semafor', 'Hide creator Field trips', 'Hide promotional content',
      'Hide videos over 20 minutes', 'Hide videos with unknown length', 'Hide items older than 3 days',
      'Hide stories with fewer than 4 outlets', 'Only show major developments in technology']) {
      samples.append(button(text, () => { field.value = text; describe(); field.focus(); }));
    }
    examples.append(samples,
      node('p', 'Names match whole words across headlines and a limited set of feed labels. Use “phrase” to match headline words alone. Publisher means the lead outlet. Place names are mentions, not your location.'),
      node('p', 'Major means five outlets or a headline milestone such as a verdict. Unknown dates and lengths pass time limits. You can hide videos with unknown length separately. Subject labels can be wrong. Check Filtered out in My edition.'));
    form.append(field, submit, cancel, preview);
    block.append(node('h2', 'What should stay out?'), node('p', 'One filter at a time. Review the matches before adding it.'), form, status, list, browser, examples);
    render();
    describe();
    // Use the same public metadata and creator selection as Watch. No
    // thumbnails, player requests or outbound preferences in a rule preview.
    let revision = 0;
    function loadVideos(current) {
      const id = ++revision;
      videos = undefined;
      window.OpenbandWatch.relatedFeed({static:true, edition:current?.meta.generated}).then(feed => {
        if (!block.isConnected || revision !== id) return;
        const names = new Map(feed.channels.map(c => [c.id, c.name]));
        videos = feed.videos.map(v => local.describe(local.videoItem(v, names.get(v.channel_id))));
        describe();
        browse();
      }).catch(() => { /* News filters remain available if Watch fails. */ });
    }
    loadVideos(edition);
    updatePreview = current => {
      if (!block.isConnected) return;
      news = newsItems(current).map(local.describe);
      loadVideos(current);
      describe();
      browse();
    };
    return block;
  }

  function settings(root, edition) {
    const section = node('section', '', 'personal preferences');
    const header = node('header', '', 'personal-head');
    header.append(node('h1', 'Manage filters', 'page-title'), link('My edition', '#for-you'));
    section.append(header, node('p', 'Filters apply to My edition and Watch in this browser. Lineup stays shared. Nothing you open, save or watch changes your interests.'));
    const toggle = input('checkbox', 'Apply my filters');
    toggle.checked = local.enabled();
    const label = node('label', '', 'personal-toggle');
    label.append(toggle, 'Apply my filters');
    toggle.addEventListener('change', () => local.set('enabled', toggle.checked));
    section.append(label, ruleEditor(edition));
    const history = node('details');
    const hidden = local.profile().hidden;
    const summary = node('summary', 'Hidden individually (' + hidden.length + ')');
    const list = node('ul', '', 'hidden-list');
    for (const item of hidden) {
      const row = node('li');
      row.append(node('span', item.title), button('Restore', async () => {
        await local.set('hidden:' + item.id, undefined);
        row.remove();
        summary.textContent = 'Hidden individually (' + list.children.length + ')';
        summary.focus();
      }));
      list.append(row);
    }
    history.append(summary, list);
    if (!hidden.length) history.append(node('p', 'Choose “Does this matter to me?” on a story, article or video to hide it.'));
    const opened = input('checkbox', 'Hide items I open');
    opened.checked = !!local.get('hideOpened');
    const openedLabel = node('label', '', 'personal-toggle');
    openedLabel.append(opened, 'Hide items I open');
    opened.addEventListener('change', () => local.set('hideOpened', opened.checked));
    const activity = node('p');
    activity.setAttribute('role', 'status');
    section.append(history, openedLabel, node('p', 'When enabled, Openband remembers opened items on this device for 90 days to remove repeats. Saves stay available.'),
      button('Clear opening history', async () => {
        await local.clearOpened();
        activity.textContent = 'Opening history cleared.';
      }), activity,
      button('Reset filters', async () => {
        if (!confirm('Remove all filters, hidden items and reading history? Saved articles and creator choices will stay.')) return;
        await local.reset();
        settings(root, edition);
        root.querySelector('input').focus();
      }));
    if (local.sample) {
      section.append(node('p', 'Sample choices stay separate from your edition and disappear when you leave or refresh.'));
      root.replaceChildren(section);
      return;
    }
    const file = node('input');
    file.type = 'file';
    file.accept = 'application/json,.json';
    file.hidden = true;
    const status = node('p');
    status.setAttribute('role', 'status');
    file.addEventListener('change', async () => {
      if (!file.files.length) return;
      try { await local.restore(file.files[0]); }
      catch { status.textContent = 'Couldn’t restore that backup. Choose a valid Openband JSON file up to 20 MB.'; }
      file.value = '';
    });
    const actions = node('div', '', 'interest-choices');
    const restore = button('Import data', () => file.click());
    restore.disabled = !local.persistent();
    actions.append(button('Export data', () => {
      const url = URL.createObjectURL(new Blob([local.backup()], { type: 'application/json' }));
      const download = link('Download', url);
      download.download = 'openband-reader.json';
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }), restore, file, button('Clear local data', async () => {
      if (!confirm('Delete all public reader data in this browser, including your saved items?')) return;
      await local.clear();
      location.reload();
    }));
    section.append(node('h2', 'Your data'), node('p', 'Backups include filters, hidden items, opening history and saved links. They are not encrypted. Clearing browser storage removes this data. Opening publisher links or loading YouTube media contacts those services.'), actions, status);
    root.replaceChildren(section);
  }
  return { feedback, myEdition, settings, omissions, notice, refreshEdition: () => refreshEdition(),
    updatePreview: edition => updatePreview(edition) };
}
