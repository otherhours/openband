const MAX_JSON_BYTES = 32 * 1024;
const SESSION_COOKIES = new Set(['__Host-daymark-access', '__Host-daymark-refresh']);
const POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function responseHeaders() {
  return new Headers({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': POLICY,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
}

function problem(status, error) {
  const headers = responseHeaders();
  if (status === 405) headers.set('Allow', 'GET, POST');
  return Response.json({ error }, { status, headers });
}

function jsonContentType(headers) {
  return headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

function upstreamUrl(projectUrl, incoming) {
  let upstream;
  try {
    upstream = new URL(projectUrl);
  } catch {
    return null;
  }
  if (upstream.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(upstream.hostname) ||
      upstream.username || upstream.password || upstream.port || upstream.pathname !== '/' ||
      upstream.search || upstream.hash) return null;

  upstream.pathname = `/functions/v1/daymark${incoming.pathname}`;
  upstream.search = incoming.search;
  return upstream;
}

function isSessionCookie(pair) {
  return pair.includes('=') && SESSION_COOKIES.has(pair.split('=', 1)[0]);
}

function sessionCookieHeader(headers) {
  return (headers.get('Cookie') ?? '').split(';').map((pair) => pair.trim())
    .filter(isSessionCookie).join('; ');
}

function setCookies(headers) {
  // Workers has getAll for Set-Cookie. Other Fetch runtimes expose getSetCookie.
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  if (typeof headers.getAll === 'function') return headers.getAll('Set-Cookie');
  return [];
}

async function readJson(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_JSON_BYTES) return { tooLarge: true };
  const reader = request.body?.getReader();
  if (!reader) return {};

  const bytes = new Uint8Array(MAX_JSON_BYTES);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_JSON_BYTES) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const body = bytes.subarray(0, length);
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    return { body };
  } catch {
    return {};
  } finally {
    reader.releaseLock();
  }
}

export async function onRequest({ request, env }) {
  const incoming = new URL(request.url);
  if (!incoming.pathname.startsWith('/api/')) return problem(404, 'Page not found.');
  if (request.method !== 'GET' && request.method !== 'POST') {
    return problem(405, 'Use GET or POST.');
  }

  const origin = request.headers.get('Origin');
  let body;
  if (request.method === 'POST') {
    if (origin !== incoming.origin) return problem(403, 'Use Openband to send this request.');
    if (!jsonContentType(request.headers)) return problem(415, 'Send application/json.');
    const json = await readJson(request);
    if (json.tooLarge) return problem(413, 'The request is too large.');
    if (!json.body) return problem(400, 'Send a valid JSON request body.');
    body = json.body;
  }

  const upstream = upstreamUrl(env.SUPABASE_URL, incoming);
  const secret = env.DAYMARK_PROXY_SECRET;
  if (!upstream || typeof secret !== 'string' || !/^[\x21-\x7e]+$/.test(secret)) {
    return problem(503, 'Openband is temporarily unavailable.');
  }

  const headers = new Headers({ Accept: 'application/json', 'x-daymark-proxy-key': secret });
  if (origin === incoming.origin) headers.set('Origin', origin);
  const shared = request.method === 'GET' && !incoming.search &&
    (incoming.pathname === '/api/public/edition' || incoming.pathname === '/api/public/watch');
  if (shared && request.headers.get('x-openband-tags') === '1') headers.set('x-openband-tags', '1');
  const cookies = shared ? '' : sessionCookieHeader(request.headers);
  if (cookies) headers.set('Cookie', cookies);
  if (body) headers.set('Content-Type', 'application/json');

  let result;
  try {
    result = await fetch(upstream, {
      method: request.method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(140_000),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError';
    return problem(timedOut ? 504 : 502, 'The Openband service did not respond. Try again.');
  }

  // The auth route always exists in the hosted app. A gateway 404 here means
  // the function is missing or misrouted, independent of the user's session.
  const missingAuthRoute = incoming.pathname === '/api/auth/session' && result.status === 404;
  if (missingAuthRoute || (result.status >= 300 && result.status < 400) || !jsonContentType(result.headers)) {
    if (result.body) await result.body.cancel().catch(() => {});
    return problem(missingAuthRoute ? 503 : 502, 'Openband is temporarily unavailable.');
  }

  const outgoing = responseHeaders();
  outgoing.set('Content-Type', result.headers.get('Content-Type'));
  const retryAfter = result.headers.get('Retry-After');
  if (retryAfter) outgoing.set('Retry-After', retryAfter);
  if (shared && result.status === 200) {
    // Edge caches can ignore arbitrary Vary values. Never share a tagged
    // response with a legacy client whose schema rejects the new field.
    if (headers.has('x-openband-tags')) {
      outgoing.set('Cache-Control', 'private, max-age=60');
      if (result.headers.get('x-openband-tags') === '1') outgoing.set('X-Openband-Tags', '1');
    } else outgoing.set('Cache-Control', 'public, max-age=60, s-maxage=300');
    outgoing.append('Vary', 'X-Openband-Tags');
  }
  for (const cookie of shared ? [] : setCookies(result.headers).filter(isSessionCookie)) {
    outgoing.append('Set-Cookie', cookie);
  }
  return new Response(result.body, { status: result.status, headers: outgoing });
}
