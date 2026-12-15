import { checkPublic } from './check-public.mjs';
import assert from 'node:assert/strict';
import { checkIllustrated } from './check-illustrated.mjs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';

// CI supplies Chromium and its matching Playwright package.
const require = createRequire(resolve(process.env.OPENBAND_BROWSER_TOOLS || '.', 'package.json'));
const { chromium } = require('playwright');
const origin = 'https://openband.test';
const files = resolve('dist');
const types = { '.json': 'application/json', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.pdf': 'application/pdf',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const policies = new Map(
  (await readFile(resolve(files, '_headers'), 'utf8')).trim().split(/\n\s*\n/).map(section => {
    return [section.split('\n')[0], section.match(/^  Content-Security-Policy:\s*(.+)$/m)?.[1]];
  })
);
const routes = JSON.parse(await readFile(resolve(files, '_routes.json'), 'utf8'));
const { default: worker } = await import(pathToFileURL(resolve(files, '_worker.js')));

async function serveAsset(request) {
  const path = new URL(request.url).pathname;
  const name = path === '/' ? 'index.html' : path.slice(1) + (extname(path) ? '' : '.html');
  const file = resolve(files, name);
  assert.ok(file.startsWith(files + '/'));
  try {
    return new Response(await readFile(file), {
      headers: {
        'Content-Type': types[extname(file)] || 'application/octet-stream',
        'Content-Security-Policy': policies.get(path) || policies.get('/*'),
      },
    });
  } catch {
    return new Response('Missing ' + path, { status: 404 });
  }
}

async function checkPersonalizedFinish(page) {
  const progress = page.locator('.paper-end');
  await progress.getByText('0 of 5 covered').waitFor();
  const storyTitles = await page.locator('#tuned-title, .lineup-row h3 a').allTextContents();
  assert.equal(storyTitles.length, 5);
  assert.equal(await progress.getByRole('link', { name: 'Get my picks' }).count(), 0);
  const brief = page.locator('.lineup-row').first();
  await brief.locator('summary').filter({ hasText: /^Rate story$/ }).click();
  await progress.getByText('0 of 5 covered').waitFor();
  await brief.getByRole('button', { name: 'Neutral', exact: true }).click();
  await progress.getByText('1 of 5 covered').waitFor();
  await page.reload();
  await progress.getByText('1 of 5 covered').waitFor();
  await brief.locator('summary').filter({ hasText: /^Neutral$/ }).click();
  assert.equal(await brief.getByRole('button', { name: 'Neutral', exact: true }).getAttribute('aria-pressed'), 'true');
  await brief.getByRole('button', { name: 'Like', exact: true }).click();
  await brief.locator('summary').filter({ hasText: /^Liked$/ }).waitFor();
  await progress.getByText('1 of 5 covered').waitFor();
  await page.locator('#tuned-title').click();
  for (const name of ['Like', 'Dislike', 'Neutral', 'Like']) {
    const headline = page.locator('.reading-header h1');
    const previousTitle = await headline.innerText();
    await page.getByRole('navigation', { name: 'Continue the edition' })
      .getByRole('button', { name, exact: true }).click();
    await page.waitForFunction(title => {
      const current = document.querySelector('.reading-header h1');
      return current ? current.textContent !== title : Boolean(document.querySelector('.paper-end'));
    }, previousTitle);
  }
  await progress.getByText('5 of 5 covered').waitFor();
  await progress.getByRole('link', { name: 'Get my picks' }).click();
  const picks = page.locator('.pick-row h2 a');
  await picks.nth(2).waitFor();
  const firstBatch = await picks.allTextContents();
  assert.equal(new Set(firstBatch).size, 3);
  assert.ok(firstBatch.every(title => !storyTitles.includes(title)));
  assert.ok((await page.locator('.pick-reason').allTextContents()).every(reason => reason.trim()));
  await picks.first().click();
  await page.locator('.story-reaction').getByRole('button', { name: 'Like', exact: true }).click();
  await page.getByText('Rated · Like', { exact: true }).waitFor();
  await page.reload();
  await page.getByText('Rated · Like', { exact: true }).waitFor();
  assert.deepEqual(await picks.allTextContents(), firstBatch);
  const getAnotherSet = page.getByRole('button', { name: 'Get another set' });
  assert.equal(await getAnotherSet.count(), 0);
  for (const [index, name] of [[1, 'Neutral'], [2, 'Dislike']]) {
    const row = page.locator('.pick-row').nth(index);
    await row.locator('summary').filter({ hasText: /^Rate$/ }).click();
    await row.getByRole('button', { name, exact: true }).click();
    await row.getByText('Rated · ' + name, { exact: true }).waitFor();
  }
  await getAnotherSet.click();
  await page.waitForFunction(previous => {
    const link = document.querySelector('.pick-row h2 a');
    return link && !previous.includes(link.textContent);
  }, firstBatch);
  const secondBatch = await picks.allTextContents();
  assert.ok(secondBatch.length > 0 && secondBatch.length <= 3);
  assert.ok(secondBatch.every(title => !firstBatch.includes(title) && !storyTitles.includes(title)));
  await page.getByRole('link', { name: 'Back to the edition' }).click();
  await progress.getByText('5 of 5 covered').waitFor();
}

const browser = await chromium.launch();
try {
  await mkdir('reading-checks', { recursive: true });
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith('/api/')) {
        errors.push('Public sample requested a private endpoint: ' + url.pathname);
        return route.abort();
      }
      const request = new Request(url);
      const response = routes.include.includes(url.pathname)
        ? await worker.fetch(request, { ASSETS: { fetch: serveAsset } })
        : await serveAsset(request);
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await checkIllustrated(page, origin, width);
    // A slow optional request must never hold the signed-in edition behind Loading.
    if (width === 1280) {
      const day = '2026-12-03';
      let releaseFollowing;
      const gate = new Promise(resolve => { releaseFollowing = resolve; });
      const requests = [];
      const signedIn = async route => {
        const path = new URL(route.request().url()).pathname;
        requests.push(path);
        if (path === '/api/following') await gate;
        const responses = {
          '/api/auth/session': { enabled: true, authenticated: true },
          '/api/edition': { today: day, dates: [day], edition: { day, stories: [], recommendations: [] } },
          '/api/following': { threads: [], resume: [] },
          '/api/refresh': { status: 'done' },
          '/api/saved': [],
          '/api/articles/1': {
            id: 1, title: 'Markup fixture', publisher: 'Test publisher', url: 'https://example.org/story',
            full_text: true, body: '<p data-extra="unused"><em>Readable text</em>' +
              '<a href="mailto:reader@example.org">Contact</a><input type="text"></p>',
          },
        };
        assert.ok(Object.hasOwn(responses, path), path);
        await route.fulfill({ json: responses[path] });
      };
      await page.route(origin + '/api/**', signedIn);
      const pending = page.waitForRequest(origin + '/api/following');
      const refreshStatus = page.waitForResponse(origin + '/api/refresh');
      try {
        // The default URL now opens Read & Watch. This original headline view
        // still performs the legacy edition's initial refresh-status check.
        await page.goto(origin + '/app?view=front-page', { waitUntil: 'domcontentloaded' });
        await pending;
        await page.getByRole('heading', { name: 'No stories in this edition' }).waitFor({ timeout: 5000 });
        const followingResponse = page.waitForResponse(origin + '/api/following');
        releaseFollowing();
        await (await followingResponse).finished();
        await (await refreshStatus).finished();
        await page.getByRole('link', { name: 'Library', exact: true }).click();
        await page.getByRole('heading', { name: 'Keep a good find' }).waitFor();
        for (const name of ['For you', 'Library', 'For you']) {
          const before = requests.length;
          await page.getByRole('link', { name, exact: true }).click();
          const heading = { Library: 'Keep a good find', 'For you': 'Your queue is empty.' }[name];
          await page.getByRole('heading', { name: heading }).waitFor();
          assert.deepEqual(requests.slice(before), [], 'Warm navigation fetched data for ' + name);
        }
        await page.goto(origin + '/app?article=1');
        const body = page.locator('.article-body');
        await body.getByText('Readable text', { exact: true }).waitFor();
        assert.equal(await body.locator('p > em').count(), 1);
        assert.equal(await body.locator('input, [data-extra], a[href]').count(), 0);
        assert.equal(await body.locator('a').innerText(), 'Contact');
      } finally {
        releaseFollowing();
        await page.unroute(origin + '/api/**', signedIn);
      }
    }
    await page.route(origin + '/api/auth/session', route => route.fulfill({
      json: { enabled: true, authenticated: false },
    }));
    await page.goto(origin);
    await page.locator('#intro-title').waitFor();
    assert.equal(await page.locator('script[type="module"][src*="/_astro/app."]').count(), 0);
    await page.goto(origin + '/?page=saved');
    await page.locator('#sign-in-email').waitFor();
    assert.equal(page.url(), origin + '/app?page=saved');
    await page.goto(origin);
    assert.equal(await page.locator('#sign-in').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: 'reading-checks/intro-' + width + '.png', fullPage: true });
    await checkPublic(page, origin, width);
    await page.goto(origin);
    await page.goto(origin + '/app?demo=1');
    await page.locator('#tuned-title').waitFor();
    assert.equal(new URL(page.url()).pathname, '/app');
    assert.match(await page.locator('.tuned-story .cover-art').evaluate(el => getComputedStyle(el).backgroundImage), /art\/space\.webp/);
    assert.equal(await page.locator('.cover-art img').count(), 0);
    assert.match(await page.locator('#tuned-title').innerText(), /DART/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: 'reading-checks/today-' + width + '.png', fullPage: true });
    if (width === 390) {
      const second = await page.locator('.lineup-story h3').first().boundingBox();
      assert.ok(second && second.y + second.height <= 844, 'Second headline should fit on a phone');
    }
    await page.locator('.tuned-story').getByRole('button', { name: 'Save story', exact: true }).click();
    await page.locator('.tuned-story').getByRole('button', { name: 'Remove saved story' }).waitFor();
    await page.locator('.paper-end').getByText('0 of 5 covered').waitFor();
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.getByRole('link', { name: /DART hits its asteroid/ }).waitFor();
    await page.getByRole('link', { name: 'Today', exact: true }).click();
    await page.locator('#tuned-title').click();
    await page.locator('.article-body p').first().waitFor();
    await page.getByRole('link', { name: 'Story background and references' }).click();
    await page.getByRole('button', { name: 'Follow story', exact: true }).click();
    await page.getByRole('button', { name: 'Following story', exact: true }).waitFor();
    await page.getByRole('link', { name: 'How to read the DART experiment', exact: true }).click();
    const evidence = page.getByRole('dialog');
    await evidence.waitFor();
    await evidence.locator('iframe, .evidence-page svg').first().waitFor();
    assert.match(await evidence.locator('footer a').getAttribute('href'), /pilot-dart-field-guide\.pdf#page=1/);
    await evidence.getByRole('button', { name: 'Back to reading' }).click();
    await evidence.waitFor({ state: 'detached' });
    await page.locator('#read-reporting').click();
    await page.locator('.article-body p').first().waitFor();
    await page.goBack();
    await page.locator('.dossier').waitFor();
    await page.screenshot({ path: 'reading-checks/story-' + width + '.png', fullPage: true });
    await page.getByRole('link', { name: 'Today', exact: true }).click();
    await checkPersonalizedFinish(page);
    await page.locator('.tuned-story').getByRole('button', { name: 'Remove saved story' }).waitFor();
    await page.locator('#edition-select').selectOption('2022-10-03');
    await page.locator('.paper-end').getByText('0 of 4 covered').waitFor();
    assert.match(await page.locator('.paper-feature').innerText(), /Frankenstein/i);
    await page.locator('#edition-select').selectOption('2022-10-12');
    await page.locator('.paper-end').getByText('0 of 5 covered').waitFor();
    await page.getByRole('heading', { name: 'Since you last read' }).waitFor();
    await page.locator('.updates-panel .thread-row a').first().click();
    await page.locator('.story-history li:nth-child(2)').waitFor();
    await page.getByRole('link', { name: 'For you', exact: true }).click();
    const queue = page.getByRole('navigation', { name: 'Reading queue' });
    const activeStory = queue.locator('.queue-story[aria-current]');
    await activeStory.waitFor();
    const firstStory = await activeStory.getAttribute('href');
    await page.getByRole('button', { name: /Mark read & continue|Finish edition/ }).click();
    await queue.locator('summary').waitFor();
    assert.ok(await queue.locator('details .queue-story').count() >= 1);
    const resumedStory = await activeStory.count() ? await activeStory.getAttribute('href') : null;
    assert.notEqual(resumedStory, firstStory);
    await page.reload();
    await queue.waitFor();
    if (resumedStory) assert.equal(await activeStory.getAttribute('href'), resumedStory);
    assert.deepEqual(errors, []);
    await context.close();
  }
  const offline = await browser.newPage();
  const external = [];
  await offline.route(/^https?:/, route => { external.push(route.request().url()); return route.abort(); });
  await offline.goto(pathToFileURL(resolve(files, 'Openband-Sample.html')).href);
  await offline.locator('#tuned-title').waitFor();
  await checkPersonalizedFinish(offline);
  await offline.locator('#edition-select').selectOption('2022-10-03');
  await offline.locator('#feature-title a').click();
  await offline.getByText('Letter 1', {exact: true}).first().waitFor();
  assert.ok((await offline.locator('.article-body').innerText()).split(/\s+/).length > 9000);
  await offline.goBack();
  await offline.locator('#edition-select').waitFor();
  assert.deepEqual(external, []);
  await offline.close();
  console.log('Desktop and mobile completed the sample story, evidence, follow and catch-up journey.');
} finally {
  await browser.close();
}
