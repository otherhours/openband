/** Browser sync engine: autodiscovery, cache: "no-store" conditional GET, backoff, and Web Worker parse. */
import { parseFeedDocument } from "../feeds/parse.ts";
import type {
  ApiErrorBody,
  DiscoveredFeed,
  FeedErrorCode,
  NormalizedFeed,
} from "../feeds/types.ts";
import type { TransientFeedLoad } from "../feeds/station.ts";
import { coerceInputUrl } from "../feeds/url.ts";
import {
  type FeedRecord,
  getFeed,
  getSettings,
  listFeeds,
  requestPersistentStorage,
  upsertFeedResult,
} from "./db.ts";
import type { ParseWorkerResponse } from "./parse.worker.ts";

export const REFRESH_COOLDOWN_MS = 120_000;
const REFRESH_CONCURRENCY = 4;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

export interface SyncDeps {
  fetchImpl?: typeof fetch;
  parseFeed?: (raw: string, feedUrl: string) => Promise<NormalizedFeed>;
  nowMs?: () => number;
}

export class SyncError extends Error {
  readonly code: FeedErrorCode;

  constructor(code: FeedErrorCode, message: string) {
    super(message);
    this.name = "SyncError";
    this.code = code;
  }
}

let sharedWorker: Worker | null = null;
let nextRequestId = 1;
const pendingParses = new Map<
  number,
  { resolve: (feed: NormalizedFeed) => void; reject: (err: Error) => void }
>();

function parseInWorker(raw: string, feedUrl: string): Promise<NormalizedFeed> {
  if (typeof Worker === "undefined") {
    return Promise.resolve().then(() => parseFeedDocument(raw, feedUrl));
  }
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL("./parse.worker.ts", import.meta.url), {
      type: "module",
    });
    sharedWorker.addEventListener("message", (event: MessageEvent<ParseWorkerResponse>) => {
      const msg = event.data;
      const pending = pendingParses.get(msg.id);
      if (!pending) return;
      pendingParses.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.feed);
      } else {
        const code = (msg.code as FeedErrorCode) || "invalid_xml";
        pending.reject(new SyncError(code, msg.message));
      }
    });
  }
  const id = nextRequestId++;
  return new Promise<NormalizedFeed>((resolve, reject) => {
    pendingParses.set(id, { resolve, reject });
    sharedWorker!.postMessage({ id, raw, feedUrl });
  });
}

function buildApiUrl(proxyBaseUrl: string, path: "/api/feed" | "/api/discover", target: string): string {
  const base = proxyBaseUrl ? proxyBaseUrl.replace(/\/+$/, "") : "";
  return `${base}${path}?url=${encodeURIComponent(target)}`;
}

async function readErrorBody(response: Response): Promise<{ code: FeedErrorCode; message: string }> {
  try {
    const body = (await response.json()) as Partial<ApiErrorBody>;
    if (body?.error?.code) {
      return {
        code: body.error.code,
        message: body.error.message || `Request failed (${response.status}).`,
      };
    }
  } catch {
    // Non-JSON error body.
  }
  return {
    code: response.status === 429 ? "rate_limited" : "upstream_network_error",
    message: `Request failed with HTTP ${response.status}.`,
  };
}

function computeBackoffMs(consecutiveErrors: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())) {
    const serverMs = Number.parseInt(retryAfterHeader.trim(), 10) * 1000;
    if (Number.isFinite(serverMs) && serverMs > 0) {
      return Math.min(serverMs, MAX_BACKOFF_MS);
    }
  }
  const exp = BASE_BACKOFF_MS * Math.pow(2, Math.max(0, consecutiveErrors - 1));
  return Math.min(exp, MAX_BACKOFF_MS);
}

export async function subscribeToUrl(
  db: IDBDatabase,
  rawInput: string,
  deps: SyncDeps = {},
): Promise<{ feed: FeedRecord; itemCount: number; candidates?: DiscoveredFeed[] }> {
  const targetUrl = coerceInputUrl(rawInput);
  if (!targetUrl) {
    throw new SyncError("invalid_url", "Please enter a valid public http(s) URL or domain.");
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const parseFn = deps.parseFeed ?? parseInWorker;
  const nowMs = deps.nowMs?.() ?? Date.now();
  const { proxyBaseUrl } = await getSettings(db);

  let feedUrlToFetch = targetUrl;
  let discoveredCandidates: DiscoveredFeed[] | undefined;

  let response = await fetchFn(buildApiUrl(proxyBaseUrl, "/api/feed", feedUrlToFetch), {
    method: "GET",
    cache: "no-store",
  });

  if (response.status === 422) {
    const err = await readErrorBody(response);
    if (err.code === "html_not_feed") {
      const discoverRes = await fetchFn(
        buildApiUrl(proxyBaseUrl, "/api/discover", targetUrl),
        { method: "GET", cache: "no-store" },
      );
      if (!discoverRes.ok) {
        const dErr = await readErrorBody(discoverRes);
        throw new SyncError(dErr.code, dErr.message);
      }
      const dBody = (await discoverRes.json()) as { candidates: DiscoveredFeed[] };
      if (!dBody.candidates?.length) {
        throw new SyncError("feed_not_found", "No RSS, Atom, or JSON Feed found at that URL.");
      }
      discoveredCandidates = dBody.candidates;
      feedUrlToFetch = dBody.candidates[0].url;
      response = await fetchFn(buildApiUrl(proxyBaseUrl, "/api/feed", feedUrlToFetch), {
        method: "GET",
        cache: "no-store",
      });
    } else {
      throw new SyncError(err.code, err.message);
    }
  }

  if (!response.ok) {
    const err = await readErrorBody(response);
    throw new SyncError(err.code, err.message);
  }

  const permanentUrl = response.headers.get("x-feed-permanent-url");
  const finalUrl = response.headers.get("x-feed-final-url") || feedUrlToFetch;
  const canonicalFeedUrl = permanentUrl || feedUrlToFetch;
  const rawText = await response.text();
  const parsed = await parseFn(rawText, finalUrl);

  const cacheHeader = response.headers.get("x-cache");
  const record = await upsertFeedResult(
    db,
    canonicalFeedUrl,
    {
      feedUrl: canonicalFeedUrl,
      title: parsed.title,
      siteUrl: parsed.siteUrl,
      format: parsed.format,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      lastFetchedAt: nowMs,
      lastSuccessAt: nowMs,
      lastCacheStatus: cacheHeader === "HIT" || cacheHeader === "MISS" ? cacheHeader : null,
      lastErrorCode: null,
      lastErrorMessage: null,
      consecutiveErrors: 0,
      nextAllowedAt: 0,
    },
    parsed.items,
    nowMs,
  );

  void requestPersistentStorage();
  return { feed: record, itemCount: parsed.items.length, candidates: discoveredCandidates };
}

export interface RefreshResult {
  feedId: string;
  status: "skipped" | "not_modified" | "updated" | "error";
  itemCount?: number;
  errorCode?: FeedErrorCode;
  errorMessage?: string;
}

export async function refreshFeed(
  db: IDBDatabase,
  feedId: string,
  options: { force?: boolean } = {},
  deps: SyncDeps = {},
): Promise<RefreshResult> {
  const feed = await getFeed(db, feedId);
  if (!feed) {
    return { feedId, status: "error", errorCode: "feed_not_found", errorMessage: "Feed not found." };
  }

  const nowMs = deps.nowMs?.() ?? Date.now();
  if (!options.force) {
    if (feed.nextAllowedAt > nowMs) {
      return { feedId, status: "skipped" };
    }
    if (feed.lastFetchedAt !== null && nowMs - feed.lastFetchedAt < REFRESH_COOLDOWN_MS) {
      return { feedId, status: "skipped" };
    }
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const parseFn = deps.parseFeed ?? parseInWorker;
  const { proxyBaseUrl } = await getSettings(db);

  const headers: Record<string, string> = {};
  if (feed.etag) headers["If-None-Match"] = feed.etag;
  if (feed.lastModified) headers["If-Modified-Since"] = feed.lastModified;

  try {
    const response = await fetchFn(buildApiUrl(proxyBaseUrl, "/api/feed", feed.feedUrl), {
      method: "GET",
      // Prevent the browser HTTP disk cache from turning a server 304 into a synthetic 200.
      cache: "no-store",
      headers,
    });

    if (response.status === 304) {
      await upsertFeedResult(
        db,
        feed.id,
        {
          etag: response.headers.get("etag") ?? feed.etag,
          lastModified: response.headers.get("last-modified") ?? feed.lastModified,
          lastFetchedAt: nowMs,
          lastSuccessAt: nowMs,
          lastCacheStatus: "304",
          lastErrorCode: null,
          lastErrorMessage: null,
          consecutiveErrors: 0,
          nextAllowedAt: 0,
        },
        null,
        nowMs,
      );
      return { feedId, status: "not_modified" };
    }

    if (!response.ok) {
      const err = await readErrorBody(response);
      const consecutiveErrors = feed.consecutiveErrors + 1;
      const backoffMs = computeBackoffMs(consecutiveErrors, response.headers.get("retry-after"));
      await upsertFeedResult(
        db,
        feed.id,
        {
          lastFetchedAt: nowMs,
          lastErrorCode: err.code,
          lastErrorMessage: err.message,
          consecutiveErrors,
          nextAllowedAt: nowMs + backoffMs,
        },
        null,
        nowMs,
      );
      return {
        feedId,
        status: "error",
        errorCode: err.code,
        errorMessage: err.message,
      };
    }

    const permanentUrl = response.headers.get("x-feed-permanent-url");
    const finalUrl = response.headers.get("x-feed-final-url") || feed.feedUrl;
    const rawText = await response.text();
    const parsed = await parseFn(rawText, finalUrl);
    const cacheHeader = response.headers.get("x-cache");

    await upsertFeedResult(
      db,
      feed.id,
      {
        feedUrl: permanentUrl || feed.feedUrl,
        title: parsed.title || feed.title,
        siteUrl: parsed.siteUrl || feed.siteUrl,
        format: parsed.format,
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        lastFetchedAt: nowMs,
        lastSuccessAt: nowMs,
        lastCacheStatus: cacheHeader === "HIT" || cacheHeader === "MISS" ? cacheHeader : null,
        lastErrorCode: null,
        lastErrorMessage: null,
        consecutiveErrors: 0,
        nextAllowedAt: 0,
      },
      parsed.items,
      nowMs,
    );

    return { feedId, status: "updated", itemCount: parsed.items.length };
  } catch (err) {
    const code = err instanceof SyncError ? err.code : "upstream_network_error";
    const message = err instanceof Error ? err.message : "Refresh failed.";
    const consecutiveErrors = feed.consecutiveErrors + 1;
    const backoffMs = computeBackoffMs(consecutiveErrors, null);
    await upsertFeedResult(
      db,
      feed.id,
      {
        lastFetchedAt: nowMs,
        lastErrorCode: code,
        lastErrorMessage: message,
        consecutiveErrors,
        nextAllowedAt: nowMs + backoffMs,
      },
      null,
      nowMs,
    );
    return { feedId, status: "error", errorCode: code, errorMessage: message };
  }
}

export async function refreshAllFeeds(
  db: IDBDatabase,
  options: { force?: boolean; concurrency?: number } = {},
  deps: SyncDeps = {},
): Promise<RefreshResult[]> {
  const feeds = await listFeeds(db);
  const concurrency = Math.max(1, options.concurrency ?? REFRESH_CONCURRENCY);
  const results: RefreshResult[] = [];
  let index = 0;

  async function worker() {
    while (index < feeds.length) {
      const current = feeds[index++];
      results.push(await refreshFeed(db, current.id, { force: options.force }, deps));
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, feeds.length) }, () => worker()),
  );
  return results;
}

/** Fetch and parse a feed purely in memory for non-destructive shared station previews. */
export async function fetchTransientFeed(
  db: IDBDatabase,
  feedUrl: string,
  deps: SyncDeps = {},
): Promise<TransientFeedLoad> {
  const fetchFn = deps.fetchImpl ?? fetch;
  const parseFn = deps.parseFeed ?? parseInWorker;
  const { proxyBaseUrl } = await getSettings(db);

  try {
    const response = await fetchFn(buildApiUrl(proxyBaseUrl, "/api/feed", feedUrl), {
      method: "GET",
      cache: "no-store",
    });
    if (!response.ok) {
      const err = await readErrorBody(response);
      return {
        feedUrl,
        ok: false,
        errorCode: err.code,
        errorMessage: err.message,
      };
    }
    const finalUrl = response.headers.get("x-feed-final-url") || feedUrl;
    const rawText = await response.text();
    const feed = await parseFn(rawText, finalUrl);
    return { feedUrl, ok: true, feed };
  } catch (err) {
    return {
      feedUrl,
      ok: false,
      errorCode: err instanceof SyncError ? err.code : "upstream_network_error",
      errorMessage: err instanceof Error ? err.message : "Failed to load shared feed.",
    };
  }
}

export async function fetchTransientStation(
  db: IDBDatabase,
  feedUrls: readonly string[],
  options: { concurrency?: number } = {},
  deps: SyncDeps = {},
): Promise<TransientFeedLoad[]> {
  const concurrency = Math.max(1, options.concurrency ?? REFRESH_CONCURRENCY);
  const results: TransientFeedLoad[] = [];
  let index = 0;

  async function worker() {
    while (index < feedUrls.length) {
      const current = feedUrls[index++];
      results.push(await fetchTransientFeed(db, current, deps));
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, feedUrls.length) }, () => worker()),
  );
  return results;
}
