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

  function feedback(story) {
    const row = node('div', '', 'story-feedback');
    if (!local.enabled()) return row;
    const key = 'signal:' + story.id;
    const rate = (title, value) => button(title, async () => {
      const rating = local.get(key)?.rating === value ? 0 : value;
      await local.signal(story, { rating });
      for (const other of document.querySelectorAll('[data-rating-for]')) {
        if (other.dataset.ratingFor === story.id) other.setAttribute('aria-pressed', String(Number(other.value) === rating));
      }
      status.textContent = rating ? 'Preference saved for For you' : 'Preference removed';
    }, local.get(key)?.rating === value);
    const status = node('span');
    status.setAttribute('role', 'status');
    for (const [title, value] of [['More like this', 1], ['Less like this', -1]]) {
      const control = rate(title, value);
      control.value = value;
      control.dataset.ratingFor = story.id;
      row.append(control);
    }
    row.append(status);
    const options = node('details', '', 'tune');
    options.append(node('summary', 'Tune For you'), row);
    return options;
  }

  function forYou(root, stories, mount) {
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
    const paint = () => {
      const selected = local.picks(stories);
      if (selected.length) mount(grid, selected);
      else grid.replaceChildren(node('p', 'You’re caught up for this edition. Try adjusting your interests or explore the lineup.', 'empty'));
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
    section.append(grid);
    paint();
  }

  function settings(root, edition) {
    const section = node('section', '', 'personal preferences');
    const title = node('h1', 'Personalization', 'page-title');
    section.append(title, node('p', 'For you uses topics, publishers and recent activity in this browser. The main lineup is the same for everyone.'));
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
    section.append(toggleLabel, link('View For you', '#for-you'));
    const profile = local.profile();
    let publishers = [...new Set([...profile.publishers, ...(edition?.sources || []).map(source => source.name)])].sort();
    section.append(node('h2', 'Follow topics'), interestChoices('topics', local.topics),
      node('h2', 'Leave out of For you'), interestChoices('muted', local.topics));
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
    history.append(node('p', 'Recent activity fades over time and expires after 90 days. A dislike outweighs a save. Follows and bookmarks stay until you remove them.'));
    const list = node('ol');
    for (const signal of profile.signals.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))) {
      const action = signal.rating === -1 ? 'Less' : signal.rating === 1 ? 'More' :
        signal.saved ? 'Saved' : signal.compared ? 'Compared' : 'Opened';
      list.append(node('li', action + ' · ' + label(signal.topic) + ' — ' + signal.title));
    }
    history.append(list);
    section.append(history, button('Reset recommendations', async () => {
      if (!confirm('Reset interests and recent activity? Saved items and creator choices will stay.')) return;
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
    section.append(node('h2', 'Your data'), node('p', 'Backups include your reading activity and saved links. They are not encrypted. Clearing browser storage removes this data. Opening publisher links or loading YouTube media contacts those services.'), actions, status);
    root.replaceChildren(section);
  }
  return { feedback, forYou, settings };
}
