import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { edition, watch } from '../../tests/public_fixture.js';

async function checkFilters(page, width, checkWidth) {
  const rule = 'Hide Prime Energy OR Logan Paul';
  const input = page.getByRole('textbox', { name: 'Filter rule' });
  const button = name => page.getByRole('button', { name, exact: true });
  const items = page.locator('.edition-entry');
  await page.locator('.filter-browser summary').click();
  await page.getByRole('searchbox', {name:'Search filter options'}).fill('Prime Energy');
  await page.locator('.filter-options button').filter({hasText:'Prime Energy'}).click();
  assert.equal(await input.inputValue(), 'Hide topic "Prime Energy"');
  await input.fill(rule);
  await page.locator('.rule-preview').getByText(/2 in news · 2 in Watch/).waitFor();
  await input.press('Enter');
  await button('Edit ' + rule).click();
  await input.fill('Hide Prime Energy unless business implications');
  await page.locator('.rule-preview').getByText(/1 in news · 2 in Watch/).waitFor();
  await button('Save changes').click();
  await button('Edit Hide Prime Energy unless business implications').click();
  await input.fill(rule);
  await input.press('Enter');
  await input.fill('Hide publisher Semafor');
  await input.press('Enter');
  await button('Remove Hide publisher Semafor').click();
  await input.fill('Only show major developments in science');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'reading-checks/rules-' + width + '.png', fullPage: true });
  await checkWidth();
  await page.locator('a[data-view="for-you"]').click();
  await items.first().waitFor();
  assert.equal(await items.count(), 11);
  const view = page.getByRole('combobox', {name: 'Filter view'});
  await view.selectOption('hidden');
  assert.equal(await items.count(), 2);
  assert.deepEqual(await items.locator('.exclusion p').allTextContents(), [rule, rule]);
  const single = items.filter({hasText:'How Prime Energy lost distribution revenue'});
  await single.getByRole('button', { name: 'Save article' }).click();
  await single.getByRole('button', { name: 'Remove saved article' }).waitFor();
  await checkWidth();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'reading-checks/relevance-' + width + '.png', fullPage: true });
  await view.selectOption('all');
  assert.equal(await items.count(), 13);
  await button('Watch').click();
  await page.locator('.ob-video-lead').waitFor();
  assert.equal(await page.locator('.ob-video').count(), 1);
  const audit = page.locator('.ob-watch .selection-audit');
  await audit.locator('summary').click();
  await audit.getByText('The downfall of Prime Energy').waitFor();
  await audit.getByText('The billion dollar hydration mystery').waitFor();
  await audit.getByText(/Feed labels · Prime Energy/).waitFor();
  await page.locator('.video-pick summary').click();
  await button('No, hide this video').click();
  await page.getByText(/All videos are filtered/).waitFor();
  await button('Undo').click();
  await page.locator('.ob-video-lead').waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'reading-checks/attention-' + width + '.png', fullPage: true });
  await button('Read').click();
  await button('Watch').click();
  await audit.locator('summary').filter({hasText:'Filtered videos (2)'}).waitFor();
  await checkWidth();
}

function relevanceFixture() {
  const article = edition.reads[0];
  const last = edition.stories.at(-1);
  const title = 'The downfall of Prime Energy';
  const stories = [...edition.stories.slice(0, -1), { ...last, title, articles: last.articles.map(a => ({ ...a, title, tags: ['Logan Paul'] })) }];
  const reads = [{ ...article, id: 'revenue', title: 'How Prime Energy lost distribution revenue', url: 'https://example.org/revenue' }];
  const video = watch.videos[0];
  const videos = [{ ...video, title, duration_seconds: 1800 }, { ...video, id: 'Ab12Cd34Ef6', title: 'The billion dollar hydration mystery', tags: ['Prime Energy', 'Logan Paul'] },
    { ...video, id: 'Ab12Cd34Ef7' }];
  return { news: { ...edition, stories, reads }, watch: { ...watch, videos } };
}

// A backup made before My edition has explicit mutes and skips alongside
// old engagement. Import via the same UI as a real browser migration.
async function checkFilterStorage(page, origin, api, restore) {
  const signal = (i, action) => {
    const {id, title, title_source} = edition.stories[i];
    return ['signal:' + id, {id, title, publisher:title_source, topic:'general',
      updated_at:new Date().toISOString(), ...action}];
  };
  const opened = (i, days) => {
    const {id, title} = edition.stories[i];
    return ['opened:' + id, {id, title, at:Date.now() - days * 86400000}];
  };
  const legacy = {version:1, records:[
    ['rules', ['Hide Microsoft', 'Prefer technology']], ['muted', ['science']],
    signal(2, {intent:'skip'}), signal(3, {rating:-1}), signal(5, {opened:true}),
    ['hideOpened', true], opened(1, 91), opened(7, 89),
  ]};
  await page.goto(origin + '/app#personalization');
  page.once('dialog', dialog => dialog.accept());
  await Promise.all([page.waitForEvent('load'), restore(Buffer.from(JSON.stringify(legacy)))]);
  const button = name => page.getByRole('button', {name, exact:true});
  await button('Edit Hide Microsoft').waitFor();
  await button('Edit Hide topic science').waitFor();
  assert.equal(await page.locator('.rule-editor li').count(), 2);
  const errors = [];
  const other = await page.context().newPage();
  other.setDefaultTimeout(6000);
  other.on('pageerror', error => errors.push(error.message));
  try {
    await other.route(origin + '/api/**', api);
    await other.goto(origin + '/app');
    const view = other.getByRole('combobox', {name:'Filter view'});
    const headline = i => other.locator('.edition-entry h2 a').filter({hasText:edition.stories[i].title});
    for (const i of [1, 3, 5, 9]) await headline(i).waitFor();
    await view.selectOption('hidden');
    for (const i of [0, 2, 4, 7]) await headline(i).waitFor();
    await view.selectOption('filtered');
    const input = page.getByRole('textbox', {name:'Filter rule'});
    await input.fill('Hide Apple');
    await input.press('Enter');
    await button('Edit Hide Apple').waitFor();
    await headline(9).waitFor({state:'detached'});
    await other.reload();
    await view.selectOption('hidden');
    await headline(9).waitFor();
    await button('Remove Hide Apple').click();
    await headline(9).waitFor({state:'detached'});
    await view.selectOption('filtered');
    await headline(9).waitFor();
    await button('Remove Hide topic science').click();
    await headline(0).waitFor();
    await other.reload();
    await headline(0).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await other.close();
  }
}

export async function checkPublic(page, origin, width) {
  const requests = [];
  const sample = relevanceFixture();
  let current = sample.news, currentWatch = sample.watch;
  let failNews = false, failWatch = false, holdNews;
  const api = async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    requests.push([req.method(), req.url()]);
    if (path === '/api/public/edition') {
      if (holdNews) await holdNews;
      return route.fulfill(failNews ? {status: 503} : {json: current});
    }
    if (path === '/api/public/watch' && failWatch) return route.fulfill({status: 503});
    if (path === '/api/public/watch') return route.fulfill({json: currentWatch});
    return route.fulfill({status: 401, json: {error: 'Private'}});
  };
  const button = name => page.getByRole('button', {name, exact: true});
  const menu = async name => {
    await page.locator('.tools summary').click();
    await page.locator('.tools').getByRole('link', {name, exact: true}).click();
  };
  const checkWidth = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const lineup = page.locator('.lineup');
  const titles = () => lineup.locator('.lineup-row-title').allTextContents();
  const picks = page.locator('a[href="#for-you"][data-view]');
  await page.route(origin + '/api/**', api);
  page.setDefaultTimeout(6000);
  try {
    await page.locator('.intro-actions a[href="/app?sample=1"]').click();
    await lineup.locator('.lineup-title').waitFor();
    const headline = lineup.locator('.lineup-title a');
    const publisher = lineup.locator('.lineup-publisher');
    const legend = lineup.locator('.rating-legend button').first();
    const original = await headline.innerText();
    await legend.press('ArrowRight');
    assert.equal(await headline.innerText(), original);
    assert.ok(await legend.evaluate(button => button === document.activeElement));
    await headline.press('ArrowRight');
    assert.notEqual(await headline.innerText(), original);
    await headline.press('ArrowLeft');
    assert.equal(await headline.innerText(), original);
    assert.equal(await publisher.innerText(), 'Read at Semafor');
    await button('Flip headline').click();
    assert.equal(await publisher.innerText(), 'Read at Riverside Journal');
    assert.equal(await publisher.getAttribute('href'), edition.stories[0].articles[1].url);
    await checkWidth();
    await button('Flip headline').click();
    await lineup.locator('.rating-segments button').first().click();
    await lineup.locator('.rating-outlets').getByText(/Riverside Journal/).waitFor();
    await lineup.locator('.rating-legend button').first().click();
    await lineup.getByText('How ratings work').click();
    await lineup.getByText('Read the method').waitFor();
    await lineup.locator('.lineup-compare').click();
    await button('Highlight different words').click();
    await page.locator('.headline-comparison mark').first().waitFor();
    await page.locator('.coverage-facts').getByText('United States').waitFor();
    await page.getByText("Check the sources", {exact:true}).waitFor();
    await page.locator(".coverage-timeline summary").press("Enter");
    const times = page.locator(".coverage-timeline time");
    await times.first().waitFor();
    assert.equal(await times.count(), 2);
    assert.match(await times.first().innerText(), /UTC$/);
    await checkWidth();
    await button('Back to lineup').click();
    await button('Save story').click();
    await button('Remove saved story').waitFor();
    await picks.click();
    const prime = page.locator('.edition-entry').filter({hasText: 'The downfall of Prime Energy'});
    await prime.locator('.tune summary').click();
    assert.equal(await page.locator('.edition-entry').count(), 13);
    await prime.getByRole('checkbox', { name:'Prime Energy', exact:true }).check();
    await prime.getByRole('checkbox', { name:'Logan Paul', exact:true }).check();
    await button('Apply 2 filters').click();
    await button('Undo').waitFor();
    assert.equal(await page.locator('.edition-entry').count(), 11);
    await button('Undo').click();
    await prime.waitFor();
    await menu('Manage filters');
    await checkFilters(page, width, checkWidth);
    current = edition;
    currentWatch = watch;
    await page.getByRole('link', {name: 'Exit sample'}).click();
    await button('Save story').waitFor();
    await page.goto(origin);
    await page.locator('.intro-actions a[href="/app"]').click();
    await lineup.getByRole('heading', {name: 'Today’s six'}).waitFor();
    await checkWidth();
    const common = await titles();
    assert.equal(common.length, 6);
    if (width === 390) {
      await button('View list').click();
      assert.ok(await page.locator('.lineup-index').evaluate(node => node === document.activeElement));
    }
    await button('Next stories').click();
    assert.ok((await titles()).every(title => !common.includes(title)));
    await button('Previous stories').click();
    assert.deepEqual(await titles(), common);
    await button('Mark 6 stories read').click();
    await button('Undo').click();
    assert.deepEqual(await titles(), common);
    await button('Mark 6 stories read').click();
    await button('Filter').click();
    await page.locator('#q').fill('noresultsxyz');
    await page.getByText('No stories match these filters.').waitFor();
    await button('Filter').click();
    await page.locator('.filter-chip').getByText(/noresultsxyz/).waitFor();
    await button('Clear all').click();
    await lineup.waitFor();
    await button('Filter').click();
    await page.locator('#q').fill(common[0]);
    await lineup.locator('.lineup-title a').filter({hasText: common[0]}).waitFor();
    await button('Flip headline').click();
    const flipped = await lineup.locator('.lineup-title a').innerText();
    await lineup.locator('.lineup-title a').click();
    await page.getByRole('heading', {name: flipped, exact: true}).waitFor();
    await button('Back to lineup').click();
    await menu('Manage filters');
    await page.waitForFunction(() => document.activeElement.matches('.preferences h1'));
    await menu('Manage filters');
    await page.waitForFunction(() => document.activeElement.matches('.preferences h1'));
    page.once('dialog', dialog => dialog.accept());
    await Promise.all([page.waitForEvent('load'), button('Clear local data').click()]);
    await picks.click();
    const entries = page.locator('.edition-entry');
    const first = entries.first();
    await first.waitFor();
    await checkWidth();
    assert.equal(await entries.count(), 12);
    await page.getByRole('combobox', {name:'Sort my edition'}).selectOption('coverage');
    await page.screenshot({path: 'reading-checks/public-picks-' + width + '.png', fullPage: true});
    const storyTitle = await first.locator('h2 a').innerText();
    await first.getByRole('button', {name:'Save story'}).click();
    await first.getByRole('button', {name:'Remove saved story'}).waitFor();
    await first.locator('h2 a').click();
    const reader = page.locator('#story-page');
    await reader.getByRole('heading', {name: 'How outlets headlined it'}).waitFor();
    assert.ok(await reader.locator('a[target="_blank"][href^="https://example.org/"]').count() >= 2);
    await button('Back to My edition').click();
    await first.waitFor();
    assert.equal(await entries.count(), 12);
    await menu('Manage filters');
    const repeats = page.getByRole('checkbox', {name:'Hide items I open'});
    assert.equal(await repeats.isChecked(), false);
    await repeats.check();
    await picks.click();
    await first.locator('h2 a').click();
    await reader.getByRole('heading', {name:storyTitle, exact:true}).waitFor();
    await button('Back to My edition').click();
    await page.locator('.edition-count').filter({hasText:'1 filtered out of 12'}).waitFor();
    await page.getByRole('combobox', {name:'Filter view'}).selectOption('hidden');
    await first.getByText('Already opened').waitFor();
    await menu('Manage filters');
    await button('Clear opening history').click();
    await page.getByText('Opening history cleared.').waitFor();
    await repeats.uncheck();
    await page.locator('[data-view="stories"]').first().click();
    await lineup.getByRole('heading', {name: 'Today’s six'}).waitFor();
    assert.deepEqual(await titles(), common);
    await page.reload();
    await lineup.getByRole('heading', {name: 'Today’s six'}).waitFor();
    assert.deepEqual(await titles(), common);
    await menu('Saved articles');
    await page.getByRole('link', {name: storyTitle, exact: true}).waitFor();
    const savedSearch = page.getByRole('searchbox', {name:'Search saved headlines and outlets'});
    await savedSearch.fill('unmatched headline');
    await page.getByText('No saved items match').waitFor();
    assert.equal(await page.locator('.saved-reading-row:visible').count(), 0);
    await checkWidth();
    await button('Clear').click();
    assert.ok(await savedSearch.evaluate(input => input === document.activeElement));
    await savedSearch.fill(' SEMAFOR ');
    await page.getByRole('link', {name:storyTitle, exact:true}).waitFor();
    // A later edition may revise a headline in place or change the cluster ID.
    // The saved title must always open the snapshot, even if news arrives late.
    current = structuredClone(edition);
    current.meta.generated = new Date(Date.now() + 60000).toISOString();
    const updated = current.stories.find(item => item.title === storyTitle);
    updated.title = updated.articles[0].title = storyTitle + ' — new details';
    updated.articles.push({...updated.articles[1], source_id:'coast', source:'North Coast Review',
      url:'https://example.org/coast/123', id:'c123', title:'A closer look at the announcement'});
    updated.article_count = updated.outlet_count = 3;
    updated.bar.left = 2;
    updated.owners = [['Riverside Media', 2], ['Semafor', 1]];
    current.sources[1].owner = 'Riverside Media';
    current.sources[0].feeds = 2;
    current.sources.push({...current.sources[1], id:'coast', name:'North Coast Review'},
      {...current.sources[0], id:'missing', name:'West Journal', owner:'West Media', feeds:1, feeds_ok:0, article_count:0});
    let release;
    holdNews = new Promise(resolve => { release = resolve; });
    const copy = page.getByRole('link', {name:storyTitle, exact:true});
    try {
      await page.reload({waitUntil:'domcontentloaded'});
      await copy.focus();
      assert.equal(await page.locator('.saved-changes').count(), 0);
    } finally {
      release();
      holdNews = undefined;
    }
    const changes = page.locator('.saved-changes');
    await changes.getByText('1 headline changed · 1 additional outlet').waitFor();
    assert.ok(await copy.evaluate(node => node === document.activeElement));
    await savedSearch.fill(storyTitle.toLowerCase());
    await copy.press('Enter');
    await reader.getByRole('heading', {name:storyTitle, exact:true}).waitFor();
    await reader.getByText(/Saved on /).waitFor();
    const owners = reader.locator('.listed-owners');
    await owners.locator('summary').click();
    await owners.getByText('Riverside Journal', {exact:true}).waitFor();
    assert.equal(await owners.getByText('Riverside Media').count(), 0);
    await button('Back to saved').click();
    await copy.waitFor();
    assert.ok(await copy.evaluate(node => node === document.activeElement));
    assert.equal(await savedSearch.inputValue(), storyTitle.toLowerCase());
    await button('Clear').click();
    updated.id = 'replacement';
    holdNews = new Promise(resolve => { release = resolve; });
    try {
      await page.locator('.tools summary').click();
      await button('Reload edition').click();
      await changes.locator('summary').focus();
    } finally {
      release();
      holdNews = undefined;
    }
    await page.locator('.saved-changes a[href="#compare/replacement"]').waitFor({state:'attached'});
    assert.ok(await changes.locator('summary').evaluate(node => node === document.activeElement));
    await page.keyboard.press('Enter');
    await changes.getByText(updated.title, {exact:true}).waitFor();
    await changes.getByText('North Coast Review', {exact:true}).waitFor();
    await checkWidth();
    await page.screenshot({path:'reading-checks/public-changes-' + width + '.png', fullPage:true});
    const live = changes.getByRole('link', {name:'Compare current coverage'});
    await live.press('Enter');
    await reader.getByRole('heading', {name:updated.title, exact:true}).waitFor();
    await owners.locator('summary').click();
    await owners.getByText('Riverside Journal · North Coast Review').waitFor();
    await checkWidth();
    await button('Back to saved').click();
    await live.waitFor();
    assert.ok(await live.evaluate(node => node === document.activeElement));
    await menu('Sources');
    const directory = page.locator('.source-directory');
    await directory.getByText('3 of 4', {exact:true}).waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    await button('Feed gaps (2)').click();
    assert.ok(await directory.locator('.choice').evaluateAll(controls => controls.every(control => {
      const label = getComputedStyle(control);
      return label.transitionDuration === '0s' && label.color === getComputedStyle(control.querySelector('span')).color;
    })));
    await page.emulateMedia({reducedMotion:'no-preference'});
    await directory.getByText('Feed unavailable').waitFor();
    await directory.getByText('1 of 2 feeds working').waitFor();
    assert.equal(await directory.locator('.source-row').count(), 2);
    await button('Shared owners (2)').click();
    const search = directory.getByRole('searchbox');
    await search.fill('riverside media');
    assert.deepEqual(await directory.locator('h2').allTextContents(), ['North Coast Review', 'Riverside Journal']);
    await checkWidth();
    await search.fill('no such publisher');
    await button('Show all outlets').click();
    assert.ok(await search.evaluate(node => node === document.activeElement));
    assert.equal(await directory.locator('.source-row').count(), 4);
    current = edition;
    // A pending or unavailable news edition must not block independent sections.
    holdNews = new Promise(resolve => { release = resolve; });
    failNews = true;
    failWatch = true;
    try {
      await page.goto(origin + '/app', {waitUntil:'domcontentloaded'});
      await button('Watch').click();
      await button('Retry videos').waitFor();
      failWatch = false;
      await button('Retry videos').click();
      await page.locator('.ob-video-lead').waitFor();
      await menu('Manage filters');
      await page.locator('.preferences').waitFor();
    } finally {
      release();
      holdNews = undefined;
    }
    await menu('Saved articles');
    await page.getByRole('link', {name:storyTitle, exact:true}).click();
    await reader.getByRole('heading', {name:storyTitle, exact:true}).waitFor();
    await button('Back to saved').click();
    await page.locator('.subnav [data-view=stories]').click();
    await button('Retry').waitFor();
    failNews = false;
    const extra = edition.stories.slice(0, 6).map((story, i) => ({
      ...story, id: 'more' + i, rank: -i, title: 'Later story ' + i, blindspot: i === 0 ? 'right' : null,
    }));
    current = {...edition, stories: [...edition.stories, ...extra]};
    await button('Retry').click();
    await page.locator('.blindspot-preview').waitFor();
    await checkWidth();
    await button('Next stories').click();
    const secondSet = await titles();
    await button('Mark 6 stories read').click();
    assert.deepEqual(await titles(), extra.map(story => story.title));
    await button('Undo').click();
    assert.deepEqual(await titles(), secondSet);
    await menu('Saved articles');
    current = {...edition, stories: edition.stories.filter(s => s.title !== storyTitle)};
    await page.reload();
    await page.getByRole('link', {name: storyTitle, exact: true}).click();
    await reader.getByRole('heading', {name: storyTitle, exact: true}).waitFor();
    await button('Back to saved').click();
    await button('Watch').click();
    await page.locator('.ob-video-lead').waitFor();
    await button('Manage creators').click();
    await button('Unfollow Field trips').click();
    const emptyWatch = page.getByText('Follow a creator to see their uploads here.');
    await emptyWatch.waitFor();
    await page.reload();
    await emptyWatch.waitFor();
    await button('Newsletter').click();
    await page.locator('a[href="https://example.org/letter"]').waitFor();
    await menu('Manage filters');
    await page.getByRole('heading', {name: 'Manage filters'}).waitFor();
    await checkWidth();
    await page.screenshot({path: 'reading-checks/public-settings-' + width + '.png', fullPage: true});
    const input = page.getByRole('textbox', { name: 'Filter rule' });
    await input.fill('Hide videos over 25 minutes');
    await input.press('Enter');
    await button('Edit Hide videos over 25 minutes').waitFor();
    await page.goto(origin + '/app');
    await page.locator('.my-edition .edition-entry').first().waitFor();
    await menu('Manage filters');
    const exporting = page.waitForEvent('download');
    await button('Export data').click();
    const backup = await readFile(await (await exporting).path());
    const exported = JSON.parse(backup);
    const storedStory = exported.records.find(([key]) => key.startsWith('save:'))[1].item;
    assert.equal(storedStory.title, storyTitle);
    assert.equal(storedStory.articles.length, 2);
    assert.ok(!exported.records.some(([key]) => key.startsWith('signal:') || key.startsWith('opened:')));
    await page.getByRole('checkbox', {name: 'Apply my filters'}).uncheck();
    await picks.click();
    await page.getByText(/Filters paused/).waitFor();
    await menu('Manage filters');
    page.once('dialog', dialog => dialog.accept());
    await button('Clear local data').click();
    await page.waitForFunction(() => document.querySelector('.personal-toggle input')?.checked);
    await menu('Saved articles');
    await page.getByText('Stories and articles you save will appear here.').waitFor();
    await menu('Manage filters');
    const file = page.locator('.preferences input[type=file]');
    const restore = buffer => file.setInputFiles({ name: 'reader.json', mimeType: 'application/json', buffer });
    const invalidRule = structuredClone(exported);
    invalidRule.records.find(([key]) => key === 'filters')[1] = ['Hide'];
    await restore(Buffer.from(JSON.stringify(invalidRule)));
    await page.getByText(/Couldn’t restore that backup/).waitFor();
    const invalid = structuredClone(exported);
    invalid.records.find(([key]) => key.startsWith('save:'))[1].item.articles[0].url = 'javascript:void(0)';
    await restore(Buffer.from(JSON.stringify(invalid)));
    await page.getByText(/Couldn’t restore that backup/).waitFor();
    page.once('dialog', dialog => dialog.accept());
    const reloaded = page.waitForEvent('load');
    await restore(backup);
    await reloaded;
    await button('Edit Hide videos over 25 minutes').waitFor();
    await page.getByRole('heading', {name: 'Manage filters'}).waitFor();
    await menu('Saved articles');
    await page.getByRole('link', {name: storyTitle, exact: true}).waitFor();
    if (width === 1280) {
      current = edition;
      currentWatch = watch;
      await checkFilterStorage(page, origin, api, restore);
    }
    if (width === 390) {
      // Storage restrictions must never prevent a new visitor from reading.
      await page.addInitScript(() => {
        if (new URLSearchParams(location.search).has('storage-disabled')) Object.defineProperty(window, 'indexedDB', {value: undefined});
      });
      await page.goto('about:blank');
      await page.goto(origin + '/app?storage-disabled=1');
      await page.locator('#storage-note').waitFor();
      await lineup.waitFor();
      await button('Save story').click();
      await button('Remove saved story').waitFor();
    }
    assert.ok(requests.every(([method, url]) => method === 'GET' &&
      [origin + '/api/public/edition', origin + '/api/public/watch'].includes(url)), JSON.stringify(requests));
  } catch (error) {
    console.error(page.url(), await page.locator('body').innerText());
    throw error;
  } finally {
    await page.unroute(origin + '/api/**', api);
    page.setDefaultTimeout(30000);
  }
}
