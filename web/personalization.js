import { parseRule, evaluator } from './relevance.js';

const node = (tag, text, className) => {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
};
const label = topic => topic[0].toUpperCase() + topic.slice(1);
function button(text, action, pressed) {
  const control = node('button', text, 'choice');
  control.type = 'button';
  if (pressed != null) {
    control.setAttribute('aria-label', text);
    control.setAttribute('aria-pressed', String(pressed));
  }
  control.addEventListener('click', action);
  return control;
}
function link(text, href) {
  const anchor = node('a', text);
  anchor.href = href;
  return anchor;
}
function choose(list, item, on) {
  return on ? [...new Set([...list, item])] : list.filter(value => value !== item);
}

export function personalize(local) {
  function interestChoices(key, labels, store = local) {
    const row = node('div', '', 'interest-choices');
    for (const value of labels) {
      const name = key === 'publishers' ? value : label(value);
      const choice = button(name, () => {
        const on = choice.getAttribute('aria-pressed') !== 'true';
        const changes = [[key, choose(store.get(key) || [], value, on)]];
        if (on && key !== 'publishers') {
          const other = key === 'topics' ? 'muted' : 'topics';
          changes.push([other, choose(store.get(other) || [], value, false)]);
          for (const control of document.querySelectorAll('[data-interest]')) {
            if (control.dataset.interest === other + '/' + value) control.setAttribute('aria-pressed', 'false');
          }
        }
        store.change(changes);
        choice.setAttribute('aria-pressed', String(on));
      }, store.get(key)?.includes(value) || false);
      if (key === 'muted') choice.setAttribute('aria-label', 'Leave ' + name + ' out of For you');
      choice.dataset.interest = key + '/' + value;
      row.append(choice);
    }
    return row;
  }

  function feedback(item, refresh) {
    const options = node('details', '', 'tune');
    if (!local.enabled()) return document.createDocumentFragment();
    const key = 'signal:' + item.id;
    const status = node('span', '', 'tune-status');
    status.setAttribute('role', 'status');
    const apply = button(item.channel_id ? 'Refresh videos' : 'Refresh picks', () => refresh?.());
    apply.hidden = true;
    const buttons = [];
    options.dataset.tune = item.id;
    options.addEventListener('sync-feedback', () => {
      for (const entry of buttons) entry.update();
      status.textContent = '';
    });
    function group(field, values, name) {
      const row = node('div', '', 'story-feedback');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', name);
      for (const [text, value] of values) {
        const choice = button(text, async () => {
          const next = local.get(key)?.[field] === value ? undefined : value;
          const patch = next == null ? {} : { rating: undefined, intent: undefined, worth: undefined };
          await local.signal(item, { ...patch, [field]: next });
          // Reader and Lineup can both be mounted for the same item.
          for (const panel of document.querySelectorAll('[data-tune]')) {
            if (panel.dataset.tune === item.id) panel.dispatchEvent(new Event('sync-feedback'));
          }
          status.textContent = next == null ? 'Preference removed.' :
            next === 'curious' ? 'Just this once. This won’t train your interests.' :
            next === 'updates' ? 'Waiting for a changed number, reversal or outcome in a related headline.' :
            'Preference saved for your next selection.';
          if (refresh) apply.hidden = false;
        }, local.get(key)?.[field] === value);
        buttons.push({ update: () => choice.setAttribute('aria-pressed', String(local.get(key)?.[field] === value)) });
        row.append(choice);
      }
      return row;
    }
    const question = 'Does this matter to me?';
    const worth = 'Was this worth my time?';
    const intent = [['Yes', 'matters'], ['Just curious', 'curious'], ['No', 'skip']];
    if (item.articles) intent.push(['Only if something changes', 'updates']);
    const manage = link('Edit my rules', '#personalization');
    options.append(node('summary', question), group('intent', intent, question),
      node('strong', worth), group('worth', [['Worth it', 1], ['Not worth it', -1]], worth),
      group('rating', [['More like this', 1], ['Less like this', -1]], 'Similar items'),
      status, apply, manage);
    return options;
  }

  function ruleEditor(edition) {
    const block = node('section', '', 'rule-editor');
    const form = node('form');
    const input = node('input');
    input.type = 'text';
    input.maxLength = 180;
    input.placeholder = 'Hide Prime Energy unless business implications';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Preference rule');
    const preview = node('p');
    preview.setAttribute('aria-live', 'polite');
    const status = node('p');
    status.setAttribute('role', 'status');
    const save = node('button', 'Add rule', 'choice');
    save.type = 'submit';
    const list = node('ul');
    let editing;
    if (!edition) window.addEventListener('openband:edition-ready', event => {
      if (block.isConnected) {
        edition = event.detail;
        describe();
      }
    }, { once: true });
    function describe() {
      const rule = parseRule(input.value);
      save.disabled = !rule;
      if (!input.value.trim()) preview.textContent = '';
      else if (!rule) preview.textContent = 'Try one sentence starting with “Prefer”, “Hide” or “Follow”.';
      else {
        preview.textContent = rule.label;
        if (edition && rule.action !== 'duration' && rule.subject?.scope !== 'creator') {
          const check = evaluator({ rules: [input.value] });
          const matches = edition.stories.filter(s => check({ ...s, topic: window.OpenbandLineup.topicOf(s) }).reason);
          preview.textContent += ' · ' + matches.length + ' grouped ' + (matches.length === 1 ? 'story' : 'stories') + ' affected in this edition';
          if (matches.length) preview.textContent += ' · ' + matches[0].title;
        }
      }
    }
    const start = rule => {
      editing = rule;
      input.value = rule || '';
      save.textContent = rule ? 'Save changes' : 'Add rule';
      cancel.hidden = !rule;
      describe();
      input.focus();
    };
    const cancel = button('Cancel', () => start());
    cancel.hidden = true;
    const rules = () => local.get('rules') || [];
    function render() {
      list.replaceChildren();
      for (const rule of rules()) {
        const row = node('li');
        const edit = button('Edit', () => start(rule));
        const remove = button('Remove', async () => {
          await local.set('rules', rules().filter(saved => saved !== rule));
          if (rule === editing) start();
          render();
          input.focus();
          status.textContent = 'Removed · ' + rule;
        });
        edit.setAttribute('aria-label', 'Edit ' + rule);
        remove.setAttribute('aria-label', 'Remove ' + rule);
        row.append(node('span', rule), edit, remove);
        list.append(row);
      }
    }
    input.addEventListener('input', () => { status.textContent = ''; describe(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const text = input.value.trim();
      const current = rules();
      if (!parseRule(text)) return;
      if (editing && !current.includes(editing)) {
        status.textContent = 'This rule has changed. Review your rules and try again.';
        start();
        render();
        return;
      }
      if (!editing && current.length >= 64) {
        status.textContent = 'Remove a rule before adding another. You can keep 64 rules.';
        return;
      }
      const next = editing ? current.map(rule => rule === editing ? text : rule) : [...current, text];
      await local.set('rules', [...new Set(next)]);
      render();
      start();
      status.textContent = 'Saved · ' + parseRule(text).label;
    });
    const examples = node('details');
    examples.append(node('summary', 'Examples and matching rules'),
      node('p', 'Choose an example to edit it. Names match whole words in headlines. Use “publisher” for the lead outlet or “creator” for a channel name. Exceptions apply only to their own rule. Muted topics and other exclusions still win.'));
    const examplesList = node('div', '', 'rule-examples');
    for (const text of ['I live in Brooklyn', 'I use GitLab', 'Prefer practical advice', 'Follow climate research',
      'Hide Prime Energy unless business implications', 'Only show major developments in technology',
      'Headlines only for politics', 'Show less of celebrity news', 'Hide publisher Semafor',
      'Prefer creator Field trips', 'Hide videos over 20 minutes']) {
      examplesList.append(button(text, () => { input.value = text; describe(); input.focus(); }));
    }
    examples.append(examplesList, node('p', 'Analysis, practical advice, long reads and business implications use headline clues. Major means five or more outlets or a possible milestone such as a final verdict. These guesses can miss context. A time limit only applies to videos with known lengths.'));
    form.append(input, save, cancel, preview);
    block.append(node('h2', 'What matters to you?'),
      node('p', 'Write one rule at a time for For you and Watch. You can include places, projects or interests. Your rules stay in this browser.'),
      form, status, list, examples);
    render();
    describe();
    return block;
  }

  function omissions(rows, name = 'Outside your selection') {
    const details = node('details', '', 'selection-audit');
    if (!rows.length) return document.createDocumentFragment();
    const search = node('input');
    search.type = 'search';
    search.placeholder = 'Search titles and reasons';
    search.setAttribute('aria-label', search.placeholder);
    const results = node('ol');
    const more = button('Show more', () => render(limit + 20));
    let limit;
    function render(count) {
      limit = count;
      const query = search.value.trim().toLowerCase();
      const matches = rows.filter(({ item, reason }) => (item.title + ' ' + reason).toLowerCase().includes(query));
      results.replaceChildren();
      for (const { item, reason } of matches.slice(0, count)) {
        const row = node('li');
        const href = item.articles ? '#story/' + encodeURIComponent(item.id) :
          item.channel_id ? 'https://www.youtube.com/watch?v=' + item.videoId : item.url;
        const title = link(item.title, href);
        if (!item.articles) {
          title.target = '_blank';
          title.rel = 'noopener noreferrer';
          title.addEventListener('click', () => local.signal(item, { opened: true }));
        }
        row.append(title, node('span', reason));
        results.append(row);
      }
      if (!matches.length) results.append(node('li', 'No matching items.'));
      more.hidden = matches.length <= count;
    }
    details.append(node('summary', name + ' (' + rows.length + ')'), link('Manage preferences', '#personalization'), search, results, more);
    details.addEventListener('toggle', () => { if (details.open) render(20); });
    search.addEventListener('input', () => render(20));
    return details;
  }

  function forYou(root, edition, mount) {
    const section = node('section', '', 'personal');
    const header = node('header', '', 'personal-head');
    const title = node('h1', 'For you', 'page-title');
    header.append(title, link('Personalization', '#personalization'));
    section.append(header);
    root.replaceChildren(section);
    if (!local.enabled()) {
      section.append(node('p', 'Personalization is off. Turn it on in settings to get your own six stories.'),
        link('Return to the lineup', '#stories'));
      return;
    }
    const choices = node('section', '', 'interest-intro');
    const grid = node('div');
    const more = node('section', '', 'individual-links');
    const refresh = () => {
      paint();
      title.tabIndex = -1;
      title.focus();
    };
    const paint = () => {
      const { selected, singles, omitted } = local.picks(edition.stories, edition.reads);
      if (selected.length) mount(grid, selected, refresh);
      else grid.replaceChildren(node('p', 'You’re caught up for this edition. Try adjusting your interests or explore the lineup.', 'empty'));
      more.replaceChildren();
      if (singles.length) more.append(node('h2', 'Individual articles'),
        node('p', 'From a single publisher. Open the original to check the reporting.'));
      for (const { item, reason, depth } of singles) {
        const entry = node('article');
        const headline = link(item.title, item.url);
        headline.target = '_blank';
        headline.rel = 'noopener noreferrer';
        headline.addEventListener('click', () => local.signal(item, { opened: true }));
        const note = reason.includes(item.source) ? [depth, reason] : [item.source, depth, reason];
        entry.append(node('p', note.join(' · '), 'pick-reason'),
          headline, window.OpenbandSaves.button(item), feedback(item, refresh));
        more.append(entry);
      }
      more.append(omissions(omitted));
    };
    if (!local.get('welcomed')) {
      const draft = new Map();
      const store = {
        get: key => draft.get(key) ?? local.get(key),
        change: changes => changes.forEach(([key, value]) => draft.set(key, value)),
      };
      const finish = async apply => {
        await local.change([...(apply ? draft : []), ['welcomed', true]]);
        if (!section.isConnected) return;
        choices.remove();
        paint();
        title.tabIndex = -1;
        title.focus();
      };
      choices.append(node('h2', 'What would you like to read more about?'),
        node('p', 'Choose a few topics or explore the selection below. Your choices and reading history stay in this browser.'),
        interestChoices('topics', local.topics, store),
        button('Create my edition', () => finish(true)),
        button('Skip for now', () => finish(false)));
      section.append(choices);
    }
    section.append(grid, more);
    paint();
  }

  function settings(root, edition) {
    const section = node('section', '', 'personal preferences');
    const title = node('h1', 'Personalization', 'page-title');
    section.append(title, node('p', 'For you uses your preferences, saves and feedback. Opening a link helps avoid repeats without teaching an interest. The main lineup stays the same for everyone.'));
    const toggle = node('input');
    toggle.type = 'checkbox';
    toggle.checked = local.enabled();
    const toggleLabel = node('label', '', 'personal-toggle');
    toggleLabel.append(toggle, ' Learn from my reading and suggest stories');
    toggle.addEventListener('change', async () => {
      toggle.disabled = true;
      await local.set('enabled', toggle.checked);
      if (!section.isConnected) return;
      settings(root, edition);
      root.querySelector('input').focus();
    });
    section.append(toggleLabel, link('View For you', '#for-you'), ruleEditor(edition));
    const profile = local.profile();
    let publishers = [...new Set([...profile.publishers, ...(edition?.sources || []).map(source => source.name)])].sort();
    section.append(node('h2', 'Follow topics'), interestChoices('topics', local.topics),
      node('h2', 'Mute topics in For you and Watch'), interestChoices('muted', local.topics));
    const sources = node('details');
    const search = node('input', '', 'search');
    search.type = 'search';
    search.placeholder = 'Search publishers';
    search.setAttribute('aria-label', search.placeholder);
    const results = node('div');
    const followed = node('details', '', 'followed-list');
    const summary = node('summary');
    const names = node('p');
    followed.append(summary, names);
    const confirmation = node('span', '', 'publisher-confirmation');
    confirmation.setAttribute('role', 'status');
    function updateFollowing() {
      const selected = local.get('publishers') || [];
      summary.textContent = 'Following (' + selected.length + ')';
      names.textContent = selected.join(' · ') || 'No publishers followed yet.';
    }
    function renderPublishers() {
      const query = search.value.trim().toLowerCase();
      const matches = publishers.filter(name => name.toLowerCase().includes(query));
      results.replaceChildren(matches.length ? interestChoices('publishers', matches) :
        node('p', 'No publishers match your search.'));
    }
    search.addEventListener('input', renderPublishers);
    let dismiss;
    results.addEventListener('click', event => {
      const control = event.target.closest('[data-interest]');
      if (!control) return;
      updateFollowing();
      control.focus({ preventScroll: true });
      clearTimeout(dismiss);
      dismiss = setTimeout(() => { confirmation.textContent = ''; }, 2500);
      const on = control.getAttribute('aria-pressed') === 'true';
      confirmation.textContent = (on ? 'Following ' : 'Unfollowed ') + control.textContent;
    });
    updateFollowing();
    renderPublishers();
    sources.append(node('summary', 'Follow publishers'), followed, search, results, confirmation);
    if (!edition) {
      const pending = node('p', 'The full publisher list will return when the edition loads.');
      sources.append(pending);
      window.addEventListener('openband:edition-ready', event => {
        if (!sources.isConnected) return;
        edition = event.detail;
        publishers = [...new Set([...publishers, ...edition.sources.map(source => source.name)])].sort();
        pending.remove();
        renderPublishers();
      }, {once: true});
    }
    section.append(sources, link('Manage creators in Watch', '#watch'));
    const history = node('details');
    history.append(node('summary', 'What Openband has learned · ' + profile.signals.length));
    history.append(node('p', 'Activity and item feedback expire after 90 days. Rules, topic choices and bookmarks stay until you remove them. Forgetting activity keeps the bookmark.'));
    const list = node('ol', '', 'learned-list');
    for (const signal of profile.signals.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))) {
      const action = signal.rating === -1 ? 'Less' : signal.rating === 1 ? 'More' :
        signal.saved ? 'Saved' : signal.compared ? 'Compared' : 'Opened';
      const intent = { matters: 'Important', skip: 'Doesn’t matter', updates: 'Monitoring changes', curious: 'Just curious' }[signal.intent];
      const worth = signal.worth ? (signal.worth > 0 ? 'Worth it' : 'Not worth it') : '';
      const row = node('li');
      const detail = [intent, worth, signal.rating || signal.saved || signal.compared || signal.opened ? action : '', label(signal.topic)].filter(Boolean);
      row.append(node('span', detail.join(' · ') + ' — ' + signal.title), button('Forget', async () => {
        await local.set('signal:' + signal.id, undefined);
        row.remove();
        history.firstChild.textContent = 'What Openband has learned · ' + list.children.length;
        history.firstChild.focus();
      }));
      list.append(row);
    }
    history.append(list);
    section.append(history, button('Reset recommendations', async () => {
      if (!confirm('Reset rules, interests and recent activity? Saved items and creator choices will stay.')) return;
      await local.reset();
      if (!section.isConnected) return;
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
    section.append(node('h2', 'Your data'), node('p', 'Backups include personal rules, reading activity and saved links. They are not encrypted. Clearing browser storage removes this data. Opening publisher links or loading YouTube media contacts those services.'), actions, status);
    root.replaceChildren(section);
  }
  return { feedback, forYou, settings, omissions };
}
