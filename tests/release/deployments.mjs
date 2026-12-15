import { edition, watch } from '../public_fixture.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { deploymentUrl } from '../../scripts/ci/pages-deployment-url.mjs';
import { verifyDeployment } from '../../scripts/ci/verify-deployed.mjs';

const commit = 'a'.repeat(40);
process.env.CI_COMMIT_SHA = commit;
const marker = JSON.stringify({ commit }) + '\n';
const routes = new Map([
  ['/', ['index.html', 'text/html', '<h1>Edition</h1>']],
  ['/app', ['app.html', 'text/html', '<h1>Read &amp; Watch</h1>']],
  ['/classic', ['classic.html', 'text/html', '<h1>Library</h1>']],
  ['/release.json', ['release.json', 'application/json', marker]],
  ['/Openband-Sample', ['Openband-Sample.html', 'text/html', '<h1>Sample</h1>']],
  ['/art/image.webp', ['art/image.webp', 'image/webp', Buffer.from([0, 255, 7])]],
]);
const build = { commit, files: [...routes.values()].map(([path, , bytes]) => ({
  path, sha256: createHash('sha256').update(bytes).digest('hex'),
})).concat([{ path: '_worker.js', sha256: 'x' }]) };
const session = { enabled: true, authenticated: false };
let stale = true;
let supportsLabels = false;
let readerPolicy = "default-src 'self'; frame-src 'self' https://www.youtube-nocookie.com";
const server = createServer((req, res) => {
  if (req.url === '/api/public/edition' || req.url === '/api/public/watch') {
    res.setHeader('Content-Type', 'application/json');
    if (supportsLabels && req.headers['x-openband-tags'] === '1') res.setHeader('X-Openband-Tags', '1');
    return res.end(JSON.stringify(req.url.endsWith('watch') ? watch : edition));
  }
  if (req.url === '/api/reader/saved') {
    res.writeHead(401);
    return res.end();
  }
  if (req.url === '/api/auth/session') {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify(session));
    res.writeHead(405, { Allow: 'GET, POST' });
    return res.end('{"error":"Use GET or POST."}');
  }
  if (req.url === '/app') res.setHeader('Content-Security-Policy', readerPolicy);
  const route = routes.get(req.url === '/app?page=saved' ? '/classic' : req.url);
  if (!route) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader('Content-Type', route[1]);
  if (stale && req.url === '/release.json') {
    stale = false;
    return res.end('{}');
  }
  res.end(route[2]);
});
server.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  await verifyDeployment(url, 'preview', build, { retryDelay: 5, timeout: 1000 });
  await verifyDeployment(url, 'backend');
  const verify = () => verifyDeployment(url, 'production', build, { retryDelay: 0 });
  await assert.rejects(verify(), /Invalid tagged response/);
  supportsLabels = true;
  await verify();
  const originalPolicy = readerPolicy;
  readerPolicy += ", default-src 'self'; frame-src 'self'";
  await assert.rejects(verify(), /policy blocks video playback/);
  readerPolicy = originalPolicy;
  session.enabled = false;
  await assert.rejects(verify(), /Unexpected anonymous session/);
  session.enabled = true;
  routes.get('/art/image.webp')[2] = Buffer.from([0, 255, 8]);
  await assert.rejects(verify(), /art\/image.webp differs/);
  routes.set('/art/image.webp', routes.get('/'));
  await assert.rejects(verify(), /served as text\/html/);
  routes.get('/release.json')[2] = marker.trimEnd();
  await assert.rejects(verify(), /release.json differs/);
} finally {
  server.closeAllConnections();
  server.close();
}

const record = {
  type: 'pages-deploy-detailed', version: 1, environment: 'preview',
  pages_project: 'openband', deployment_id: 'abc12345-1111-2222-3333-444444444444',
  url: 'https://abc12345.openband.pages.dev', alias: 'https://mr-4.openband.pages.dev',
  deployment_trigger: { metadata: { commit_hash: commit } },
};
const parse = (values = {}) => deploymentUrl(JSON.stringify({ ...record, ...values }), 'preview', commit);
assert.equal(parse(), record.url);
assert.throws(() => parse({ url: record.alias }));
assert.throws(() => parse({ url: 'https://abc12345.other.pages.dev' }));
assert.throws(() => parse({ environment: 'production' }));
assert.throws(() => parse({ pages_project: 'other' }));
assert.throws(() => parse({ deployment_trigger: {} }));
console.log('Verified Pages URL discovery, propagation retries, asset bytes, MIME types and edge behavior.');
