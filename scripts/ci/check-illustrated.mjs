import assert from 'node:assert/strict';

const published = '2026-12-09T12:00:00Z';
const channel = { id: 'UCAAAAAAAAAAAAAAAAAAAAAA', name: 'Warfronts' };
const video = {
  id: 'Ab12Cd34Ef5', channel_id: channel.id, title: 'The week in world affairs', published,
  thumbnail: '/illustrated/art/world.webp',
};
const first = {
  id: 'a1', source_id: 'semafor', source: 'Semafor', title: 'Scientists map the night sky',
  url: 'https://www.semafor.com/article/reader-check', summary: 'Two observatories compared their data.',
  published, lean_slug: 'center', lean_label: 'Center',
};
const second = {
  ...first, id: 'a2', source_id: 'wapo', source: 'The Washington Post',
  title: 'A new look at the night sky', url: 'https://www.washingtonpost.com/science/reader-check',
};
const story = {
  id: 's000000000001', title: first.title, title_source: first.source, summary: first.summary,
  rank: 1, outlet_count: 2, article_count: 2, countries: ['US'], bar: { center: 2 },
  owners: [['Semafor', 1], ['Nash Holdings', 1]], articles: [first, second],
  framing: [{ lean_slug: 'center', lean_label: 'Center', count: 2, article: first }],
};
const edition = {
  meta: { generated: published }, sources: [], stories: [story],
  reads: [{ ...first, excerpt: first.summary }],
};

// Exercise the same production entry point as an authenticated reader. Only
// private responses and the cross-origin video player use fixtures.
export async function checkIllustrated(page, origin, width) {
  const responses = {
    '/api/reader/edition': edition,
    '/api/reader/watch': { channels: [channel], videos: [video] },
    '/api/reader/uploads': { channels: [channel], videos: [video] },
  };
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
    assert.ok(Object.hasOwn(responses, path), 'Unexpected illustrated reader API request: ' + path);
    await route.fulfill({ json: responses[path] });
  };
  const player = 'https://www.youtube-nocookie.com/embed/' + video.id + '*';
  await page.route(origin + '/api/**', api);
  await page.route(player, route => route.fulfill({ contentType: 'text/html', body: '<title>Player</title>' }));
  try {
    await page.goto(origin + '/app');
    await page.locator('#sign-in-email').fill('reader@example.invalid');
    await page.locator('#sign-in-password').fill(crypto.randomUUID());
    await page.locator('#sign-in button[type=submit]').click();
    await page.getByRole('heading', { name: first.title, exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/app');
    const cover = page.locator('.lineup-cover');
    assert.match(await cover.evaluate(el => getComputedStyle(el).backgroundImage), /\/illustrated\/art\/science\.webp/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: 'reading-checks/illustrated-' + width + '.png', fullPage: true });

    await page.getByRole('button', { name: 'Flip headline' }).click();
    await page.getByRole('heading', { name: second.title, exact: true }).waitFor();
    await page.getByRole('link', { name: 'Compare 2 outlets' }).click();
    const comparison = page.getByRole('dialog');
    await comparison.getByRole('heading', { name: first.title }).waitFor();
    await comparison.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('link', { name: 'Deep reads', exact: true }).click();
    await page.getByRole('button', { name: 'Semafor', exact: true }).click();
    assert.equal(await page.locator('.desk-entry[open] a.desk-link').getAttribute('href'), first.url);
    assert.equal(await page.locator('.desk').evaluate(el => getComputedStyle(el).getPropertyValue('--desk-ink').trim()), '#244239');

    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    const lead = page.locator('.ob-video-lead');
    const youtube = 'https://www.youtube.com/watch?v=' + video.id;
    assert.equal(await lead.getAttribute('href'), youtube);
    const embedded = page.waitForResponse(player);
    await lead.click();
    await (await embedded).finished();
    const dialog = page.getByRole('dialog', { name: video.title });
    assert.equal(await dialog.getByRole('link', { name: /Watch on YouTube/ }).getAttribute('href'), youtube);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Read', exact: true }).click();
    await page.locator('.desk-entry[open]').waitFor();
    await page.locator('summary[aria-label="Edition menu"]').click();
    assert.equal(await page.getByRole('link', { name: 'Saved articles' }).getAttribute('href'), '/app?page=saved');
    expireNextEdition = true;
    await page.reload();
    await page.locator('#sign-in-email').waitFor();
  } finally {
    await page.unroute(origin + '/api/**', api);
    await page.unroute(player);
  }
}
