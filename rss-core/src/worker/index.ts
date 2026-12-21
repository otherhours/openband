/** Stateless Cloudflare Worker serving /api/feed and /api/discover with edge caching & SSRF guards. */
import { discoverFeedLinks, fallbackFeedPaths } from "../feeds/discover.ts";
import { decodeFeed, sniffFeedText } from "../feeds/sniff.ts";
import type { ApiErrorBody, DiscoveredFeed, FeedErrorCode } from "../feeds/types.ts";
import { coerceInputUrl, validatePublicURL } from "../feeds/url.ts";
import {
  DISCOVER_MAX_BYTES,
  type DnsGuard,
  FEED_MAX_BYTES,
  PROBE_MAX_BYTES,
  safePublicFetch,
  UpstreamError,
} from "./safe-fetch.ts";

export interface RateLimiterBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface WorkerEnv {
  FEED_RATE_LIMITER?: RateLimiterBinding;
  DISCOVER_RATE_LIMITER?: RateLimiterBinding;
  /** Comma-separated origins allowed for cross-origin BYO-proxy setups (empty = same-origin only). */
  ALLOW_CORS_ORIGINS?: string;
}

export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface WorkerDeps {
  fetchImpl?: typeof fetch;
  cache?: EdgeCache | null;
  dnsGuard?: DnsGuard;
  nowMs?: () => number;
}

const FEED_EDGE_TTL_SECONDS = 600;
const NEGATIVE_ERROR_TTL_SECONDS = 60;
const CACHE_KEY_ORIGIN = "https://feed-cache.internal/v1/feed";

function getEdgeCache(deps?: WorkerDeps): EdgeCache | null {
  if (deps && "cache" in deps) return deps.cache ?? null;
  const globalCaches = (globalThis as { caches?: { default?: EdgeCache } }).caches;
  return globalCaches?.default ?? null;
}

function allowedCorsOrigins(env: WorkerEnv): Set<string> {
  if (!env.ALLOW_CORS_ORIGINS) return new Set();
  return new Set(
    env.ALLOW_CORS_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function applySecurityHeaders(headers: Headers, corsOrigin: string | null): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Referrer-Policy", "no-referrer");
  if (corsOrigin) {
    headers.set("Access-Control-Allow-Origin", corsOrigin);
    headers.set("Access-Control-Allow-Headers", "If-None-Match, If-Modified-Since");
    headers.set("Access-Control-Expose-Headers", "ETag, Last-Modified, X-Feed-Final-Url, X-Feed-Permanent-Url, X-Feed-Format, X-Cache, Retry-After");
    headers.set("Vary", "Origin");
  }
}

function errorResponse(
  code: FeedErrorCode,
  status: number,
  message: string,
  corsOrigin: string | null,
  extra: { upstreamStatus?: number; retryAfterSeconds?: number } = {},
): Response {
  const payload: ApiErrorBody = {
    error: {
      code,
      message,
      ...(extra.upstreamStatus !== undefined ? { upstreamStatus: extra.upstreamStatus } : {}),
    },
  };
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (extra.retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(extra.retryAfterSeconds));
  }
  applySecurityHeaders(headers, corsOrigin);
  return new Response(JSON.stringify(payload), { status, headers });
}

function enforceSameOriginOrAllowed(
  request: Request,
  env: WorkerEnv,
): { ok: true; corsOrigin: string | null } | { ok: false; response: Response } {
  const requestOrigin = request.headers.get("origin");
  const allowed = allowedCorsOrigins(env);
  const corsOrigin = requestOrigin && allowed.has(requestOrigin) ? requestOrigin : null;

  if (request.method === "OPTIONS" && corsOrigin) {
    const headers = new Headers({
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Max-Age": "600",
    });
    applySecurityHeaders(headers, corsOrigin);
    return { ok: false, response: new Response(null, { status: 204, headers }) };
  }

  if (request.method !== "GET") {
    return {
      ok: false,
      response: errorResponse(
        "method_not_allowed",
        405,
        "Only GET requests are supported.",
        corsOrigin,
      ),
    };
  }

  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (fetchSite === "cross-site" && !corsOrigin) {
    return {
      ok: false,
      response: errorResponse(
        "forbidden_origin",
        403,
        "Cross-site requests to this endpoint are not allowed.",
        null,
      ),
    };
  }

  return { ok: true, corsOrigin };
}

function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
}

function stripWeak(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
}

export function matchesConditional(
  requestHeaders: Headers,
  etag: string | null,
  lastModified: string | null,
): boolean {
  const ifNoneMatch = requestHeaders.get("if-none-match");
  if (ifNoneMatch) {
    if (ifNoneMatch.trim() === "*") return true;
    if (!etag) return false;
    const target = stripWeak(etag);
    return ifNoneMatch.split(",").some((candidate) => stripWeak(candidate) === target);
  }
  const ifModifiedSince = requestHeaders.get("if-modified-since");
  if (ifModifiedSince && lastModified) {
    const clientTime = Date.parse(ifModifiedSince);
    const resourceTime = Date.parse(lastModified);
    if (Number.isFinite(clientTime) && Number.isFinite(resourceTime)) {
      return resourceTime <= clientTime;
    }
  }
  return false;
}

async function computeWeakEtag(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  let hex = "";
  for (let i = 0; i < 16; i++) {
    hex += digest[i].toString(16).padStart(2, "0");
  }
  return `W/"${hex}"`;
}

function buildClientFeedResponse(
  source: Response,
  requestHeaders: Headers,
  cacheStatus: "HIT" | "MISS",
  corsOrigin: string | null,
): Response {
  const etag = source.headers.get("etag");
  const lastModified = source.headers.get("last-modified");
  const headers = new Headers();

  for (const name of [
    "etag",
    "last-modified",
    "x-feed-final-url",
    "x-feed-permanent-url",
    "x-feed-format",
    "retry-after",
  ]) {
    const val = source.headers.get(name);
    if (val) headers.set(name, val);
  }
  headers.set("X-Cache", cacheStatus);
  headers.set("Cache-Control", "private, no-cache");
  applySecurityHeaders(headers, corsOrigin);

  // Never turn cached negative errors into 304.
  if (source.status >= 400) {
    headers.set("Content-Type", "application/json; charset=utf-8");
    return new Response(source.body, { status: source.status, headers });
  }

  if (matchesConditional(requestHeaders, etag, lastModified)) {
    return new Response(null, { status: 304, headers });
  }

  headers.set("Content-Type", "text/plain; charset=utf-8");
  return new Response(source.body, { status: 200, headers });
}

function feedCacheRequest(canonicalUrl: string): Request {
  return new Request(`${CACHE_KEY_ORIGIN}?url=${encodeURIComponent(canonicalUrl)}`, {
    method: "GET",
  });
}

function parseTargetUrl(requestUrl: URL): string | null {
  const raw = requestUrl.searchParams.get("url") ?? "";
  if (!raw.trim()) return null;
  const coerced = coerceInputUrl(raw);
  return coerced && validatePublicURL(coerced) ? coerced : null;
}

export async function handleFeedGet(
  request: Request,
  env: WorkerEnv,
  ctx: WaitUntilContext,
  corsOrigin: string | null,
  deps?: WorkerDeps,
): Promise<Response> {
  if (env.FEED_RATE_LIMITER) {
    const decision = await env.FEED_RATE_LIMITER.limit({ key: clientIp(request) });
    if (!decision.success) {
      return errorResponse(
        "rate_limited",
        429,
        "Too many feed requests. Please retry shortly.",
        corsOrigin,
        { retryAfterSeconds: 60 },
      );
    }
  }

  const requestUrl = new URL(request.url);
  const targetUrl = parseTargetUrl(requestUrl);
  if (!targetUrl) {
    return errorResponse(
      "invalid_url",
      400,
      "Query parameter `url` must be a public http(s) URL without credentials or custom ports.",
      corsOrigin,
    );
  }

  const cache = getEdgeCache(deps);
  const cacheKey = feedCacheRequest(targetUrl);
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return buildClientFeedResponse(cached, request.headers, "HIT", corsOrigin);
    }
  }

  try {
    const upstream = await safePublicFetch(targetUrl, {
      maxBytes: FEED_MAX_BYTES,
      userAgent: `LocalRSS/1.0 (+${requestUrl.origin})`,
      fetchImpl: deps?.fetchImpl,
      dnsGuard: deps?.dnsGuard,
    });

    const contentType = upstream.headers.get("content-type") ?? "";
    const text = decodeFeed(upstream.body, contentType);
    const sniff = sniffFeedText(text, contentType);

    if (sniff.kind === "html") {
      return errorResponse(
        "html_not_feed",
        422,
        "URL returned an HTML page rather than a feed.",
        corsOrigin,
      );
    }
    if (sniff.unsafeEntity) {
      return errorResponse(
        "unsafe_xml",
        422,
        "Feed declares XML entities or an unsupported doctype.",
        corsOrigin,
      );
    }
    if (sniff.kind === "unknown") {
      return errorResponse(
        "not_a_feed",
        422,
        "URL did not return a recognized RSS, Atom, or JSON Feed.",
        corsOrigin,
      );
    }

    const encoded = new TextEncoder().encode(text);
    const etag = upstream.headers.get("etag") ?? await computeWeakEtag(encoded);
    const lastModified = upstream.headers.get("last-modified");

    const cacheHeaders = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": `public, s-maxage=${FEED_EDGE_TTL_SECONDS}`,
      ETag: etag,
      "X-Feed-Final-Url": upstream.finalUrl,
      "X-Feed-Format": sniff.kind,
    });
    if (lastModified) cacheHeaders.set("Last-Modified", lastModified);
    if (upstream.permanentUrl) {
      cacheHeaders.set("X-Feed-Permanent-Url", upstream.permanentUrl);
    }

    const cacheable = new Response(encoded, { status: 200, headers: cacheHeaders });
    if (cache) {
      ctx.waitUntil(cache.put(cacheKey, cacheable.clone()));
    }
    return buildClientFeedResponse(cacheable, request.headers, "MISS", corsOrigin);
  } catch (err) {
    if (err instanceof UpstreamError) {
      const response = errorResponse(
        err.code,
        err.status,
        err.message,
        corsOrigin,
        {
          upstreamStatus: err.upstreamStatus,
          retryAfterSeconds: err.retryAfterSeconds,
        },
      );
      // Negative-cache upstream bot challenges & 429/503s to avoid retry storms.
      if (
        cache &&
        (err.code === "upstream_challenged" ||
          err.upstreamStatus === 429 ||
          err.upstreamStatus === 503)
      ) {
        const ttl = err.retryAfterSeconds ?? NEGATIVE_ERROR_TTL_SECONDS;
        const negativeHeaders = new Headers({
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, s-maxage=${ttl}`,
          "Retry-After": String(ttl),
        });
        ctx.waitUntil(
          cache.put(
            cacheKey,
            new Response(await response.clone().text(), {
              status: err.status,
              headers: negativeHeaders,
            }),
          ),
        );
      }
      return response;
    }
    return errorResponse(
      "upstream_network_error",
      502,
      err instanceof Error ? err.message : "Unexpected upstream error.",
      corsOrigin,
    );
  }
}

export async function handleDiscoverGet(
  request: Request,
  env: WorkerEnv,
  corsOrigin: string | null,
  deps?: WorkerDeps,
): Promise<Response> {
  if (env.DISCOVER_RATE_LIMITER) {
    const decision = await env.DISCOVER_RATE_LIMITER.limit({ key: clientIp(request) });
    if (!decision.success) {
      return errorResponse(
        "rate_limited",
        429,
        "Too many discovery requests. Please retry shortly.",
        corsOrigin,
        { retryAfterSeconds: 60 },
      );
    }
  }

  const requestUrl = new URL(request.url);
  const targetUrl = parseTargetUrl(requestUrl);
  if (!targetUrl) {
    return errorResponse(
      "invalid_url",
      400,
      "Query parameter `url` must be a public http(s) URL.",
      corsOrigin,
    );
  }

  const userAgent = `LocalRSS/1.0 (+${requestUrl.origin})`;
  try {
    const fetched = await safePublicFetch(targetUrl, {
      maxBytes: DISCOVER_MAX_BYTES,
      partial: true,
      userAgent,
      accept:
        "application/atom+xml, application/rss+xml, application/feed+json, application/xml, text/xml;q=0.9, text/html;q=0.8, */*;q=0.1",
      fetchImpl: deps?.fetchImpl,
      dnsGuard: deps?.dnsGuard,
    });

    const contentType = fetched.headers.get("content-type") ?? "";
    const text = decodeFeed(fetched.body, contentType);
    const sniff = sniffFeedText(text, contentType);

    if (sniff.kind === "xml" && !sniff.unsafeEntity) {
      const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      });
      applySecurityHeaders(headers, corsOrigin);
      const candidates: DiscoveredFeed[] = [
        { url: fetched.finalUrl, title: "", format: "xml" },
      ];
      return new Response(JSON.stringify({ candidates }), { status: 200, headers });
    }
    if (sniff.kind === "json") {
      const headers = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      });
      applySecurityHeaders(headers, corsOrigin);
      const candidates: DiscoveredFeed[] = [
        { url: fetched.finalUrl, title: "", format: "json" },
      ];
      return new Response(JSON.stringify({ candidates }), { status: 200, headers });
    }

    let candidates: DiscoveredFeed[] = [];
    if (sniff.kind === "html") {
      candidates = discoverFeedLinks(text, fetched.finalUrl);
    }

    let challengedError: UpstreamError | null = null;
    if (candidates.length === 0) {
      for (const probeUrl of fallbackFeedPaths(fetched.finalUrl)) {
        try {
          const probe = await safePublicFetch(probeUrl, {
            maxBytes: PROBE_MAX_BYTES,
            partial: true,
            timeoutMs: 4_000,
            userAgent,
            fetchImpl: deps?.fetchImpl,
            dnsGuard: deps?.dnsGuard,
          });
          const probeType = probe.headers.get("content-type") ?? "";
          const probeSniff = sniffFeedText(decodeFeed(probe.body, probeType), probeType);
          if ((probeSniff.kind === "xml" && !probeSniff.unsafeEntity) || probeSniff.kind === "json") {
            candidates.push({
              url: probe.finalUrl,
              title: "",
              format: probeSniff.kind,
            });
          }
        } catch (probeErr) {
          if (probeErr instanceof UpstreamError && probeErr.code === "upstream_challenged") {
            challengedError = probeErr;
          }
          // Ignore individual 404/network probe misses and continue.
        }
      }
    }

    if (candidates.length === 0) {
      if (challengedError) {
        return errorResponse(
          challengedError.code,
          challengedError.status,
          challengedError.message,
          corsOrigin,
          { upstreamStatus: challengedError.upstreamStatus },
        );
      }
      return errorResponse(
        "feed_not_found",
        422,
        "No RSS, Atom, or JSON Feed was found at that URL.",
        corsOrigin,
      );
    }

    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    });
    applySecurityHeaders(headers, corsOrigin);
    return new Response(JSON.stringify({ candidates }), { status: 200, headers });
  } catch (err) {
    if (err instanceof UpstreamError) {
      return errorResponse(err.code, err.status, err.message, corsOrigin, {
        upstreamStatus: err.upstreamStatus,
        retryAfterSeconds: err.retryAfterSeconds,
      });
    }
    return errorResponse(
      "upstream_network_error",
      502,
      err instanceof Error ? err.message : "Discovery request failed.",
      corsOrigin,
    );
  }
}

export async function handleApiRequest(
  request: Request,
  env: WorkerEnv,
  ctx: WaitUntilContext,
  deps?: WorkerDeps,
): Promise<Response> {
  const originCheck = enforceSameOriginOrAllowed(request, env);
  if (!originCheck.ok) return originCheck.response;

  const pathname = new URL(request.url).pathname;
  if (pathname === "/api/feed") {
    return handleFeedGet(request, env, ctx, originCheck.corsOrigin, deps);
  }
  if (pathname === "/api/discover") {
    return handleDiscoverGet(request, env, originCheck.corsOrigin, deps);
  }
  return errorResponse(
    "feed_not_found",
    404,
    "Unknown API route.",
    originCheck.corsOrigin,
  );
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: WaitUntilContext): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith("/api/")) {
      return handleApiRequest(request, env, ctx);
    }
    return new Response("Not Found", { status: 404 });
  },
};
