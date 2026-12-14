import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { edition, watch } from '../../tests/public_fixture.js';

export async function checkPublic(page, origin, width) {
  const requests = [];
  let current = edition;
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
    if (path === '/api/public/watch') return route.fulfill({json: watch});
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
    await lineup.locator('.rating-segments button').first().click();
    await lineup.locator('.rating-outlets').getByText(/Riverside Journal/).waitFor();
    await lineup.locator('.rating-legend button').first().click();
    await lineup.getByText('How ratings work').click();
    await lineup.getByText('Read the method').waitFor();
    await lineup.locator('.lineup-compare').click();
    await button('Highlight different words').click();
    await page.locator('.headline-comparison mark').first().waitFor();
    await page.locator('.coverage-facts').getByText('United States').waitFor();
    await checkWidth();
    await button('Back to lineup').click();
    await button('Save story').click();
    await button('Remove saved story').waitFor();
    await picks.click();
    await button('Science').click();
    await page.locator('.subnav [data-view=stories]').click();
    await picks.click();
    assert.equal(await button('Science').getAttribute('aria-pressed'), 'false');
    await button('Science').click();
    await button('Skip for now').click();
    await menu('Personalization');
    assert.equal(await page.locator('[data-interest="topics/science"]').getAttribute('aria-pressed'), 'false');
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
    await menu('Personalization');
    await page.waitForFunction(() => document.activeElement.matches('.preferences h1'));
    await page.getByText('Follow publishers', {exact:true}).click();
    await page.getByRole('searchbox', {name:'Search publishers'}).fill('river');
    await button('Riverside Journal').click();
    await page.locator('.publisher-confirmation').filter({hasText: 'Following Riverside Journal'}).waitFor();
    assert.ok(await button('Riverside Journal').evaluate(el => el === document.activeElement && el.getBoundingClientRect().top >= 0));
    await button('Riverside Journal').click();
    page.once('dialog', dialog => dialog.accept());
    await Promise.all([page.waitForEvent('load'), button('Clear local data').click()]);
    await picks.click();
    await page.locator('.interest-intro').waitFor();
    await button(width === 390 ? 'Science' : 'Technology').click();
    await button('Create my edition').click();
    await page.locator('.interest-intro').waitFor({state: 'hidden'});
    await lineup.locator('.pick-reason').waitFor();
    await checkWidth();
    assert.equal((await titles()).length, 6);
    assert.match(await lineup.locator('.lineup-title').innerText(), width === 390 ? /NASA|Researchers|space/ : /Microsoft|OpenAI|Apple/);
    await page.screenshot({path: 'reading-checks/public-picks-' + width + '.png', fullPage: true});
    await lineup.locator('.tune summary').click();
    await button('More like this').click();
    await lineup.getByText('Preference saved').waitFor();
    assert.equal(await button('More like this').getAttribute('aria-pressed'), 'true');
    const storyTitle = await lineup.locator('.lineup-title').innerText();
    await button('Save story').click();
    await button('Remove saved story').waitFor();
    await lineup.locator('.lineup-title a').click();
    const reader = page.locator('#story-page');
    await reader.getByRole('heading', {name: 'How outlets headlined it'}).waitFor();
    assert.ok(await reader.locator('a[target="_blank"][href^="https://example.org/"]').count() >= 2);
    await button('Back to For you').click();
    await page.locator('[data-view="stories"]').first().click();
    await lineup.getByRole('heading', {name: 'Today’s six'}).waitFor();
    assert.deepEqual(await titles(), common);
    await page.reload();
    await lineup.getByRole('heading', {name: 'Today’s six'}).waitFor();
    assert.deepEqual(await titles(), common);
    await menu('Saved articles');
    await page.getByRole('link', {name: storyTitle, exact: true}).waitFor();
    // A pending or unavailable news edition must not block independent sections.
    let release;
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
      await menu('Personalization');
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
    await menu('Personalization');
    await page.getByRole('heading', {name: 'Personalization'}).waitFor();
    await checkWidth();
    await page.screenshot({path: 'reading-checks/public-settings-' + width + '.png', fullPage: true});
    const exporting = page.waitForEvent('download');
    await button('Export data').click();
    const backup = await readFile(await (await exporting).path());
    const exported = JSON.parse(backup);
    assert.ok(exported.records.some(([key]) => key.startsWith('save:')));
    assert.ok(exported.records.some(([key]) => key.startsWith('signal:')));
    await page.getByRole('checkbox').uncheck();
    await picks.click();
    await page.getByText(/Personalization is off/).waitFor();
    await menu('Personalization');
    page.once('dialog', dialog => dialog.accept());
    await button('Clear local data').click();
    await page.waitForFunction(() => document.querySelector('.personal-toggle input')?.checked);
    await menu('Saved articles');
    await page.getByText('Stories and articles you save will appear here.').waitFor();
    await menu('Personalization');
    const file = page.locator('.preferences input[type=file]');
    const restore = buffer => file.setInputFiles({ name: 'reader.json', mimeType: 'application/json', buffer });
    const invalid = structuredClone(exported);
    invalid.records.find(([key]) => key.startsWith('save:'))[1].item.articles[0].url = 'javascript:void(0)';
    await restore(Buffer.from(JSON.stringify(invalid)));
    await page.getByText(/Couldn’t restore that backup/).waitFor();
    page.once('dialog', dialog => dialog.accept());
    const reloaded = page.waitForEvent('load');
    await restore(backup);
    await reloaded;
    await page.getByRole('heading', {name: 'Personalization'}).waitFor();
    await menu('Saved articles');
    await page.getByRole('link', {name: storyTitle, exact: true}).waitFor();
    if (width === 390) {
      // Storage restrictions must never prevent a new visitor from reading.
      await page.addInitScript(() => {
        if (location.hash === '#storage-disabled') Object.defineProperty(window, 'indexedDB', {value: undefined});
      });
      await page.goto('about:blank');
      await page.goto(origin + '/app#storage-disabled');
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
