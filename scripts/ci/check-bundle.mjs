import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const output = join(process.cwd(), 'dist');
for (const file of ['style.css', 'mark.svg', '_headers', '_routes.json', 'source-directory.js']) {
  assert.deepEqual(await readFile(join(output, file)), await readFile(join('web', file)), file);
}
assert.match(await readFile(join(output, 'about.html'), 'utf8'), /Read a sample edition/);
const app = await readFile(join(output, 'index.html'), 'utf8');
assert.equal(await readFile(join(output, 'app.html'), 'utf8'), app);
assert.match(app, /src="\/illustrated-entry.js"/);
assert.match(app, /<html\b[^>]*\bdata-hosted\b/);
assert.match(app, /id="read-tab"/);
assert.match(app, /data-view="watch"/);
assert.match(app, /data-view="newsletter"/);
assert.match(app, /href="\/illustrated\/openband\.css"/);
for (const file of ['app.js', 'reading-desk.css', 'lineup.js', 'watch.js', 'art/science.webp', 'fonts/Geist.woff2']) {
  assert.deepEqual(await readFile(join(output, 'illustrated', file)), await readFile(join('reader/web', file)), file);
}
assert.match(await readFile(join(output, 'classic.html'), 'utf8'), /<script type="module" src="\/_astro\/[^"]+\.js"/);
const routes = JSON.parse(await readFile(join(output, '_routes.json'), 'utf8'));
assert.ok(routes.include.includes('/api/*'));
assert.ok(routes.include.includes('/app'), 'Pages must execute the routing worker on the legacy reader URL');
const { default: worker } = await import(pathToFileURL(join(output, '_worker.js')));
const assets = { fetch: () => new Response('edition') };
const home = await worker.fetch(new Request('https://daymark.test/'), { ASSETS: assets });
assert.equal(await home.text(), 'edition');
const api = await worker.fetch(new Request('https://daymark.test/api/auth/session'), { ASSETS: assets });
assert.equal(api.status, 503, 'The bundled API proxy should require its deployment configuration');
console.log('Pages assets, routes and bundled worker verified.');
