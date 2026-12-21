import { validatePublic } from '../../supabase/functions/daymark/public-edition.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const reserved = new Set(['_worker.js', '_routes.json', '_headers', '_redirects']);
const mimeTypes = {
  '.html': ['text/html'], '.css': ['text/css'],
  '.js': ['application/javascript', 'text/javascript'],
  '.json': ['application/json'], '.pdf': ['application/pdf'],
  '.svg': ['image/svg+xml'], '.webp': ['image/webp'],
  '.woff2': ['font/woff2'], '.txt': ['text/plain'],
};

function assetPath(path) {
  const encoded = '/' + path.split('/').map(encodeURIComponent).join('/');
  // Use the canonical Pages URL so a redirect or a SPA fallback cannot pass as a file.
  return encoded.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
}

function contentType(response) {
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

async function request(origin, path, method, signal) {
  return fetch(new URL(path, origin), {
    method, redirect: 'manual', headers: { 'Accept-Encoding': 'identity' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
}

async function verifyAsset(origin, { path, sha256 }, signal, servedPath = assetPath(path)) {
  const response = await request(origin, servedPath, 'GET', signal);
  if (response.status !== 200) throw new Error(path + ' returned HTTP ' + response.status);
  const expectedTypes = mimeTypes[extname(path)];
  if (expectedTypes && !expectedTypes.includes(contentType(response))) {
    throw new Error(path + ' was served as ' + contentType(response));
  }
  if (path === 'index.html' || path === 'app.html') {
    const policies = (response.headers.get('content-security-policy') || '').split(',');
    for (const policy of policies) {
      const frames = policy.split(';').map(rule => rule.trim().split(/\s+/)).find(rule => rule[0] === 'frame-src');
      if (!frames?.slice(1).some(source => source === 'https://www.youtube-nocookie.com')) throw new Error('The live reader policy blocks video playback');
    }
  }
  const digest = createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex');
  if (digest !== sha256) throw new Error(path + ' differs from the accepted build');
}

async function verifyEdge(origin, environment, signal) {
  const production = environment !== 'preview';
  const response = await request(origin, '/api/auth/session', production ? 'GET' : 'OPTIONS', signal);
  const expected = production ? 200 : 405;
  if (response.status !== expected || contentType(response) !== 'application/json') {
    throw new Error('/api/auth/session returned HTTP ' + response.status + ' (' + contentType(response) + ')');
  }
  const body = await response.json();
  if (production) {
    if (body.enabled !== true || body.authenticated !== false) throw new Error('Unexpected anonymous session');
    for (const [part, path] of [['news', '/api/public/edition'], ['watch', '/api/public/watch']]) {
      const shared = await request(origin, path, 'GET', signal);
      if (shared.status !== 200 || shared.headers.has('set-cookie') || contentType(shared) !== 'application/json') {
        throw new Error('Invalid anonymous response from ' + path);
      }
      validatePublic(part, await shared.json());
    }
    const saved = await request(origin, '/api/reader/saved', 'GET', signal);
    if (saved.status !== 401) throw new Error('Owner bookmarks are not protected');
    await saved.body?.cancel();
  } else if (response.headers.get('allow') !== 'GET, POST' || body.error !== 'Use GET or POST.') {
    throw new Error('Preview did not return the expected Openband API method response');
  }
}

function publicAssets({ files, commit }) {
  if (!/^[0-9a-f]{40}$/.test(commit) || commit !== process.env.CI_COMMIT_SHA) {
    throw new Error('Build commit differs from CI_COMMIT_SHA');
  }
  const marker = files.find(file => file.path === 'release.json');
  const markerDigest = createHash('sha256').update(JSON.stringify({ commit }) + '\n').digest('hex');
  if (marker?.sha256 !== markerDigest) throw new Error('Build is missing its exact release marker');
  const assets = files.filter(file => file !== marker && !reserved.has(file.path));
  if (!assets.some(file => file.path === 'index.html')) throw new Error('Build is missing index.html');

  return [marker, ...assets];
}

export async function verifyDeployment(origin, environment, build, {
  timeout = 150_000, retryDelay = 5_000,
} = {}) {
  origin = new URL(origin);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')) {
    throw new Error('Expected an HTTPS deployment origin');
  }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Expected a deployment origin without credentials or a path');
  }
  if (!['production', 'preview', 'backend'].includes(environment)) throw new Error('Expected preview, backend or production');
  const [marker, ...assets] = environment === 'backend' ? [] : publicAssets(build);
  const deadline = AbortSignal.timeout(timeout);
  for (;;) {
    const attempt = new AbortController();
    const signal = AbortSignal.any([deadline, attempt.signal]);
    try {
      if (marker) await verifyAsset(origin, marker, signal);
      for (let i = 0; i < assets.length; i += 6) {
        await Promise.all(assets.slice(i, i + 6).map(file => verifyAsset(origin, file, signal)));
      }
      const classic = assets.find(asset => asset.path === 'classic.html');
      if (classic) await verifyAsset(origin, classic, signal, '/app?page=saved');
      await verifyEdge(origin, environment, signal);
      console.log('Verified ' + environment + ' API at ' + origin.origin +
        (marker ? ' and ' + (assets.length + 1) + ' public files for ' + build.commit : ''));
      return;
    } catch (error) {
      attempt.abort();
      if (deadline.aborted || retryDelay === 0) throw error;
      console.warn('Waiting for ' + origin.origin + ' (' + error.message + ')');
      try {
        await delay(retryDelay, undefined, { signal: deadline });
      } catch {
        throw error;
      }
    }
  }
}

if (import.meta.main) {
  const [origin, environment] = process.argv.slice(2);
  const build = environment === 'backend' ? undefined : JSON.parse(await readFile('.ci/build.json', 'utf8'));
  await verifyDeployment(origin, environment, build);
}
