import assert from 'node:assert/strict';

const published = '2026-12-09T12:00:00Z';
const channel = { id: 'UCAAAAAAAAAAAAAAAAAAAAAA', name: 'Warfronts' };
const video = {
  id: 'Ab12Cd34Ef5', channel_id: channel.id, title: 'The week in world affairs', published,
  thumbnail: '/illustrated/art/world.webp',
};
const first = {
  id: '1111111111111111', source_id: 'semafor', source: 'Semafor',
  title: 'NASA announces DART changed the orbit of asteroid Dimorphos',
  url: 'https://www.semafor.com/article/dart-orbit', published,
  summary: 'NASA confirmed the DART spacecraft shortened the orbit of asteroid Dimorphos by 32 minutes. Two observatories measured the change after the impact.',
  lean_slug: 'center', lean_label: 'Center',
};
const second = {
  ...first, id: '2222222222222222', source_id: 'wapo', source: 'The Washington Post',
  title: 'Chile telescopes track asteroid debris after NASA DART impact',
  url: 'https://www.washingtonpost.com/science/asteroid-debris',
  summary: 'Chile’s telescopes recorded the dust plume for six hours after the impact.',
};
const repeated = {
  ...first, id: '3333333333333333', source_id: 'abc', source: 'ABC News',
  url: 'https://abcnews.go.com/science/asteroid-orbit',
};
const followup = {
  id: 'aaaa000000000001', source_id: 'semafor', source: 'Semafor', published,
  title: 'How NASA measured the DART impact on asteroid Dimorphos',
  url: 'https://www.semafor.com/article/measuring-dart',
  excerpt: 'The observatories tracked the changing intervals between eclipses to measure the new orbital period.',
};
const story = {
  id: 's000000000001', title: first.title, title_source: first.source, summary: first.summary,
  first_published: published, last_published: published, rank: 100, outlet_count: 3, article_count: 3, countries: ['US'], bar: { center: 3 },
  owners: [['Semafor', 1], ['Nash Holdings', 1], ['Disney', 1]], articles: [first, second, repeated],
  framing: [{ lean_slug: 'center', lean_label: 'Center', count: 3, article: first }],
  consensus: { text: first.summary, leans: ['Center'], outlets: [first.source, second.source] },
};
const otherTitles = [
  'Scientists map the night sky from Chile',
  'NASA opens a new moon laboratory',
  'Senate votes on a transportation bill',
  'Microsoft adds new keyboard controls',
  'Bank announces an interest rate change',
  'Film festival releases its schedule',
  'France hosts a summit on Ukraine',
  ...Array.from({ length: 6 }, (_, i) => 'NASA mission update ' + (i + 1)),
];
const otherStories = otherTitles.map((title, i) => {
  const articles = [first, repeated].map((article, j) => ({
    ...article, id: (100 + i * 2 + j).toString(16).padStart(16, '0'),
    title, summary: '', url: new URL('/news/' + (i + 2), article.url).href,
  }));
  return {
    id: 's' + (i + 2).toString(16).padStart(12, '0'), rank: 99 - i,
    title, title_source: first.source, articles, summary: '', first_published: published, last_published: published,
    outlet_count: 2, article_count: 2, countries: ['US'], bar: { center: 2 },
    framing: [], owners: [['Semafor', 1], ['Disney', 1]],
  };
});
const closing = 'The mission team will compare the final orbital measurements with observations from the following year.';
Object.assign(first, { paragraphs: [first.summary, closing], text_source: 'publisher', text_url: first.url });
Object.assign(followup, {
  paragraphs: [followup.excerpt, 'The longer baseline will help the team account for seasonal variations.'],
  text_source: 'Wayback Machine', text_url: 'https://web.archive.org/web/20261209180000/' + followup.url,
});
const blindspot = otherStories[2];
Object.assign(blindspot, {
  blindspot: 'right', camp_counts: { left: 4, center: 1, right: 1 },
  camp_rates: { left: 0.2, center: 0.125, right: 0.05 },
  article_count: 6, outlet_count: 6,
});
const edition = {
  meta: { generated: published, pools: { left: 20, center: 8, right: 20 } },
  sources: [], stories: [story, ...otherStories], reads: [followup],
  newsletters: [{
    name: 'Test letter', topic: 'Design', status: 'feed',
    issues: [{ title: 'A better type specimen', url: 'https://example.org/letter', published,
      paragraphs: ['How to compare typefaces in a reading app.'],
      links: [{ label: 'Specimen', url: 'https://example.org/specimen' }] }],
  }],
};

// Exercise the same production entry point as an authenticated reader. Only
// private responses and the cross-origin video player use fixtures.
export async function checkIllustrated(page, origin, width) {
  const responses = {
    '/api/reader/watch': { channels: [channel], videos: [video] },
    '/api/reader/uploads': { channels: [channel], videos: [video] },
  };
  const saved = new Map();
  let currentEdition = edition;
  let signedIn = false;
  let expireNextEdition = false;
  const api = async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/session') {
      return route.fulfill({ json: { enabled: true, authenticated: signedIn } });
    }
    if (path === '/api/auth/sign-in') {
      assert.equal(route.request().method(), 'POST');
      signedIn = true;
      return route.fulfill({ json: { authenticated: true } });
    }
    if (path === '/api/reader/edition' && expireNextEdition) {
      signedIn = false;
      return route.fulfill({ status: 401, json: { error: 'Sign in to view the edition.' } });
    }
    assert.ok(signedIn, 'Reader requested a private edition before sign-in');
    if (path === '/api/reader/saved') {
      if (route.request().method() === 'GET') {
        const rows = [...saved.values()].map(item => ({
          id: item.id, title: item.title, source: item.title_source || item.source,
          kind: item.id === story.id ? 'story' : 'article',
        }));
        return route.fulfill({ json: rows });
      }
      assert.equal(route.request().method(), 'POST');
      const { id, value } = route.request().postDataJSON();
      const item = [story, followup].find(candidate => candidate.id === id);
      assert.ok(item, 'Tried to bookmark an item outside the fixture edition');
      if (value) saved.set(id, item);
      else saved.delete(id);
      return route.fulfill({ json: { saved: value } });
    }
    if (path.startsWith('/api/reader/saved/')) {
      const item = saved.get(path.split('/').pop());
      return route.fulfill(item ? { json: item } : { status: 404 });
    }
    if (path === '/api/reader/edition') return route.fulfill({ json: currentEdition });
    assert.ok(Object.hasOwn(responses, path), 'Unexpected illustrated reader API request: ' + path);
    await route.fulfill({ json: responses[path] });
  };
  const player = 'https://www.youtube-nocookie.com/embed/' + video.id + '*';
  await page.route(origin + '/api/**', api);
  await page.route(player, route => route.fulfill({ contentType: 'text/html', body: '<title>Player</title>' }));
  try {
    await page.goto(origin + '/app?owner=1');
    await page.locator('#sign-in-email').fill('reader@example.invalid');
    await page.locator('#sign-in-password').fill(crypto.randomUUID());
    await page.locator('#sign-in button[type=submit]').click();
    await page.getByRole('heading', { name: first.title, exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/app');
    const cover = page.locator('.lineup-cover');
    assert.match(await cover.evaluate(el => getComputedStyle(el).backgroundImage), /\/illustrated\/art\/science\.webp/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: 'reading-checks/illustrated-' + width + '.png', fullPage: true });

    const newsletter = page.getByRole('navigation', { name: 'Edition', exact: true })
      .getByRole('button', { name: 'Newsletter', exact: true });
    await newsletter.click();
    const newsletterTitle = page.getByRole('heading', { name: 'Newsletter', exact: true, level: 1 });
    await newsletterTitle.waitFor();
    await page.locator('.newsletter-publication summary').filter({ hasText: 'A better type specimen' }).click();
    await page.getByText('How to compare typefaces in a reading app.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: /Specimen ↗/ }).getAttribute('href'), 'https://example.org/specimen');
    assert.equal(new URL(page.url()).hash, '#newsletter');
    assert.equal(await newsletter.getAttribute('aria-current'), 'page');
    assert.equal(await page.locator('#read-tools').isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.reload();
    await newsletterTitle.waitFor();

    await page.goBack();
    await page.getByRole('heading', { name: first.title, exact: true }).waitFor();

    const lineup = page.locator('.lineup');
    const headline = lineup.getByRole('link', { name: first.title, exact: true });
    const reader = page.locator('#story-page');
    async function backTo(label) {
      await reader.getByRole('button', { name: 'Back to ' + label, exact: true }).click();
    }
    async function expectReader(title) {
      await reader.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await page.getByRole('main').count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await lineup.getByRole('heading', { name: 'Today’s six', exact: true }).waitFor();
    const initialRows = lineup.locator('.lineup-row:visible');
    assert.equal(await initialRows.count(), width === 390 ? 5 : 6);
    assert.ok(!(await initialRows.allTextContents()).some(text => text.includes(otherTitles[0])),
      'The first six should span topics ahead of another highly ranked science story');
    if (width === 390) {
      assert.ok(!(await initialRows.allTextContents()).some(text => text.includes(first.title)));
      await lineup.getByRole('heading', { name: 'In the lineup' }).waitFor();
    }
    await lineup.getByText('In brief', { exact: true }).waitFor();
    await lineup.getByText(first.summary, { exact: true }).waitFor();
    await headline.scrollIntoViewIfNeeded();
    const lineupScroll = await page.evaluate(() => window.scrollY);
    await headline.click();
    await expectReader(first.title);
    assert.equal(await lineup.isVisible(), false);
    await reader.getByText(closing, { exact: true }).waitFor();
    assert.equal(await reader.getByRole('link', { name: /Read at Semafor/ }).getAttribute('href'), first.url);
    assert.ok(await reader.locator('#reader-title').evaluate(el => el === document.activeElement));
    await page.screenshot({ path: 'reading-checks/illustrated-story-' + width + '.png', fullPage: true });
    await reader.getByRole('button', { name: 'Save story', exact: true }).click();
    await reader.getByRole('button', { name: 'Remove saved story', exact: true }).waitFor();

    const related = reader.getByRole('link', { name: new RegExp(followup.title) });
    await related.click();
    await expectReader(followup.title);
    await reader.getByText(followup.paragraphs.at(-1), { exact: true }).waitFor();
    assert.equal(await reader.getByRole('link', { name: 'Archived copy ↗' }).getAttribute('href'), followup.text_url);
    await reader.getByRole('button', { name: 'Save article', exact: true }).click();
    await reader.getByRole('button', { name: 'Remove saved article', exact: true }).waitFor();
    await page.goBack();
    await expectReader(first.title);
    await page.goForward();
    await expectReader(followup.title);
    await backTo('story');
    await expectReader(first.title);
    await backTo('lineup');
    await reader.waitFor({ state: 'hidden' });
    assert.ok(await headline.evaluate(el => el === document.activeElement));
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - lineupScroll) <= 1);
    await lineup.getByRole('button', { name: 'Remove saved story', exact: true }).waitFor();

    await page.getByRole('button', { name: 'Flip headline' }).click();
    const variant = lineup.getByRole('link', { name: second.title, exact: true });
    await variant.click();
    await expectReader(second.title);
    assert.equal(new URL(page.url()).hash, '#story/' + story.id + '/' + second.id);
    await reader.getByText(second.summary, { exact: true }).waitFor();
    await backTo('lineup');
    await variant.waitFor();
    assert.ok(await variant.evaluate(el => el === document.activeElement));
    await lineup.getByRole('link', { name: 'Compare 3 outlets' }).click();
    await expectReader(first.title);
    await reader.getByText(/Shared wording.*2 outlets/i).waitFor();
    const alternate = reader.locator('.headline-group').filter({ hasText: second.title });
    const source = alternate.getByRole('link', { name: second.source, exact: true });
    await source.click();
    await expectReader(second.title);
    assert.equal(await reader.locator('a[href="' + second.url + '"]').count(), 1);
    await backTo('comparison');
    await expectReader(first.title);
    assert.ok(await source.evaluate(el => el === document.activeElement));
    await backTo('lineup');
    await reader.waitFor({ state: 'hidden' });

    await lineup.getByRole('button', { name: /Browse all 14 stories/i }).click();
    await lineup.getByRole('heading', { name: 'Full edition', exact: true }).waitFor();
    await lineup.getByRole('heading', { name: otherTitles[0], exact: true }).waitFor();
    await page.getByRole('link', { name: 'Blindspots', exact: true }).click();
    const flagged = page.locator('.story-line').filter({ hasText: blindspot.title });
    await flagged.getByText(/Left 4 of 20.*20%.*Right 1 of 20.*5%/i).waitFor();

    await page.getByRole('link', { name: 'Lineup', exact: true }).click();
    await lineup.getByRole('button', { name: /Back to today’s six/i }).click();
    const rowTitles = lineup.locator('.lineup-row-title');
    const firstBatch = await rowTitles.allTextContents();
    assert.equal(firstBatch.length, 6);
    await lineup.locator('.lineup-row').nth(3).click();
    await lineup.getByRole('heading', { name: firstBatch[3], exact: true }).waitFor();
    assert.deepEqual(await rowTitles.allTextContents(), firstBatch);
    const advance = lineup.getByRole('button', { name: 'Mark this set complete and show the next stories' });
    await advance.click();
    await lineup.getByText('6 of 8 unread', { exact: true }).waitFor();
    const secondBatch = await rowTitles.allTextContents();
    assert.equal(secondBatch.length, 6);
    assert.ok(secondBatch.every(title => !firstBatch.includes(title)));
    await page.reload();
    await advance.waitFor();
    assert.deepEqual(await rowTitles.allTextContents(), secondBatch);
    await page.getByRole('link', { name: 'Blindspots', exact: true }).click();
    await page.getByText('You’ve completed all the blindspot stories in this edition.').waitFor();

    await page.getByRole('link', { name: 'Lineup', exact: true }).click();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    const search = page.getByRole('searchbox');
    await search.fill(blindspot.title);
    await page.getByText('You’ve completed all stories matching these filters.').waitFor();
    await search.fill('');
    await advance.click();
    await lineup.getByText('2 of 2 unread', { exact: true }).waitFor();
    const lastBatch = await rowTitles.allTextContents();
    assert.equal(new Set([...firstBatch, ...secondBatch, ...lastBatch]).size, edition.stories.length);
    await lineup.getByRole('button', { name: 'Mark the final set complete' }).click();
    const caughtUp = page.getByText('You’re caught up on this lineup.');
    await caughtUp.waitFor();
    assert.ok(await caughtUp.evaluate(node => node === document.activeElement));
    await page.reload();
    await caughtUp.waitFor();
    assert.equal(await rowTitles.count(), 0);

    await page.getByRole('link', { name: 'Deep reads', exact: true }).click();
    await page.getByRole('button', { name: 'Semafor', exact: true }).click();
    assert.equal(await page.locator('.desk-entry[open] a.desk-link').getAttribute('href'), followup.url);
    assert.equal(await page.locator('.desk').evaluate(el => getComputedStyle(el).getPropertyValue('--desk-ink').trim()), '#244239');
    const deskArticle = page.locator('.desk-entry[open]').getByRole('link', { name: 'Open in reader' });
    await deskArticle.click();
    await expectReader(followup.title);
    await backTo('deep reads');
    await deskArticle.waitFor();
    assert.ok(await deskArticle.evaluate(el => el === document.activeElement));

    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    const lead = page.locator('.ob-video-lead');
    const youtube = 'https://www.youtube.com/watch?v=' + video.id;
    assert.equal(await lead.getAttribute('href'), youtube);
    const embedded = page.waitForResponse(player);
    await lead.click();
    await (await embedded).finished();
    const videoDialog = page.getByRole('dialog', { name: video.title });
    assert.equal(await videoDialog.getByRole('link', { name: /Watch on YouTube/ }).getAttribute('href'), youtube);
    await videoDialog.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Read', exact: true }).click();
    await page.locator('.desk-entry[open]').waitFor();
    await page.locator('summary[aria-label="Edition menu"]').click();
    await page.getByRole('link', { name: /^Saved/ }).click();
    const savedStory = page.getByRole('link', { name: first.title, exact: true });
    const savedArticle = page.getByRole('link', { name: followup.title, exact: true });
    await savedStory.waitFor();
    await savedArticle.waitFor();
    assert.equal(await page.getByRole('link', { name: 'Earlier saved articles' }).getAttribute('href'), '/app?page=saved');
    currentEdition = { ...edition, meta: { ...edition.meta, generated: '2026-12-10T12:00:00Z' }, stories: otherStories, reads: [] };
    await page.reload();
    await savedStory.click();
    await expectReader(first.title);
    await reader.getByRole('button', { name: 'Remove saved story', exact: true }).click();
    await reader.getByRole('button', { name: 'Save story', exact: true }).waitFor();
    await backTo('saved');
    await savedStory.waitFor({ state: 'hidden' });
    await savedArticle.click();
    await expectReader(followup.title);
    await reader.getByText(followup.excerpt, { exact: true }).waitFor();
    await backTo('saved');
    await savedArticle.waitFor();
    assert.ok(await savedArticle.evaluate(el => el === document.activeElement));
    await page.goto('about:blank');
    await page.goto(origin + '/app?owner=1#read/' + followup.id);
    await expectReader(followup.title);
    await backTo('deep reads');
    await reader.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'Deep reads', exact: true }).waitFor();
    await page.goto('about:blank');
    await page.goto(origin + '/app?owner=1#story/no-longer-in-edition');
    await reader.getByRole('heading', { level: 1, name: /no longer|unavailable/i }).waitFor();
    await backTo('lineup');
    await reader.waitFor({ state: 'hidden' });
    await lineup.getByText('6 of 13 unread', { exact: true }).waitFor();
    expireNextEdition = true;
    await page.reload();
    await page.locator('#sign-in-email').waitFor();
  } finally {
    await page.unroute(origin + '/api/**', api);
    await page.unroute(player);
  }
}
