import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const output = join(process.cwd(), 'dist');
for (const file of ['style.css', 'mark.svg', '_headers', '_routes.json']) {
  assert.deepEqual(await readFile(join(output, file)), await readFile(join('web', file)), file);
}
assert.match(await readFile(join(output, 'index.html'), 'utf8'), /Read a sample edition/);
assert.match(await readFile(join(output, 'app.html'), 'utf8'), /<script type="module" src="\/_astro\/[^"]+\.js"/);
const routes = JSON.parse(await readFile(join(output, '_routes.json'), 'utf8'));
assert.ok(routes.include.includes('/api/*'));
const { default: worker } = await import(pathToFileURL(join(output, '_worker.js')));
const assets = { fetch: () => new Response('edition') };
const home = await worker.fetch(new Request('https://daymark.test/'), { ASSETS: assets });
assert.equal(await home.text(), 'edition');
const api = await worker.fetch(new Request('https://daymark.test/api/auth/session'), { ASSETS: assets });
assert.equal(api.status, 503, 'The bundled API proxy should require its deployment configuration');
console.log('Pages assets, routes and bundled worker verified.');
