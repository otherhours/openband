/** Local-first IndexedDB storage for feeds, normalized items, and reader settings. */
import { type FeedKind, parseKindOverrides } from "../feeds/classify.ts";
import { escapeHTML } from "../feeds/sanitize.ts";
import type { FeedErrorCode, FeedFormat, NormalizedItem } from "../feeds/types.ts";
import { normalizeURL } from "../feeds/url.ts";

export const DB_NAME = "rss_reader_v1";
export const DB_VERSION = 1;
export const MAX_UNSAVED_ITEMS_PER_FEED = 200;

export interface FeedRecord {
  id: string;
  feedUrl: string;
  title: string;
  siteUrl: string;
  format: FeedFormat;
  etag: string | null;
  lastModified: string | null;
  lastFetchedAt: number | null;
  lastSuccessAt: number | null;
  lastCacheStatus: "HIT" | "MISS" | "304" | null;
  lastErrorCode: FeedErrorCode | null;
  lastErrorMessage: string | null;
  consecutiveErrors: number;
  nextAllowedAt: number;
  createdAt: number;
}

export interface ItemRecord extends NormalizedItem {
  id: string;
  feedId: string;
  firstSeenAt: number;
  readAt: number | null;
  savedAt: number | null;
}

interface SettingRecord {
  key: string;
  value: string;
}

export interface ReaderSettings {
  proxyBaseUrl: string;
  feedKindOverrides: Record<string, FeedKind>;
}

export interface FeedUpsertMeta {
  feedUrl?: string;
  title?: string;
  siteUrl?: string;
  format?: FeedFormat;
  etag?: string | null;
  lastModified?: string | null;
  lastFetchedAt: number;
  lastSuccessAt?: number | null;
  lastCacheStatus?: "HIT" | "MISS" | "304" | null;
  lastErrorCode?: FeedErrorCode | null;
  lastErrorMessage?: string | null;
  consecutiveErrors?: number;
  nextAllowedAt?: number;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed."));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
  });
}

export function openReaderDB(name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("feeds")) {
        const feeds = db.createObjectStore("feeds", { keyPath: "id" });
        feeds.createIndex("lastFetchedAt", "lastFetchedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("items")) {
        const items = db.createObjectStore("items", { keyPath: "id" });
        items.createIndex("feedId", "feedId", { unique: false });
        items.createIndex("publishedAt", "publishedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains("settings")) {
        db.createObjectStore("settings", { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB."));
  });
}

export function itemKey(feedId: string, externalId: string): string {
  return `${feedId}::${externalId}`;
}

export async function upsertFeedResult(
  db: IDBDatabase,
  feedId: string,
  meta: FeedUpsertMeta,
  incomingItems: NormalizedItem[] | null,
  nowMs = Date.now(),
): Promise<FeedRecord> {
  const tx = db.transaction(["feeds", "items"], "readwrite");
  const done = txDone(tx);
  const feedsStore = tx.objectStore("feeds");
  const itemsStore = tx.objectStore("items");

  const existingFeed = (await requestToPromise(feedsStore.get(feedId))) as
    | FeedRecord
    | undefined;

  const nextFeed: FeedRecord = {
    id: feedId,
    feedUrl: meta.feedUrl ?? existingFeed?.feedUrl ?? feedId,
    title: meta.title ?? existingFeed?.title ?? feedId,
    siteUrl: meta.siteUrl ?? existingFeed?.siteUrl ?? "",
    format: meta.format ?? existingFeed?.format ?? "xml",
    etag: meta.etag !== undefined ? meta.etag : (existingFeed?.etag ?? null),
    lastModified: meta.lastModified !== undefined
      ? meta.lastModified
      : (existingFeed?.lastModified ?? null),
    lastFetchedAt: meta.lastFetchedAt,
    lastSuccessAt: meta.lastSuccessAt !== undefined
      ? meta.lastSuccessAt
      : (existingFeed?.lastSuccessAt ?? null),
    lastCacheStatus: meta.lastCacheStatus !== undefined
      ? meta.lastCacheStatus
      : (existingFeed?.lastCacheStatus ?? null),
    lastErrorCode: meta.lastErrorCode !== undefined
      ? meta.lastErrorCode
      : (existingFeed?.lastErrorCode ?? null),
    lastErrorMessage: meta.lastErrorMessage !== undefined
      ? meta.lastErrorMessage
      : (existingFeed?.lastErrorMessage ?? null),
    consecutiveErrors: meta.consecutiveErrors ?? existingFeed?.consecutiveErrors ?? 0,
    nextAllowedAt: meta.nextAllowedAt ?? existingFeed?.nextAllowedAt ?? 0,
    createdAt: existingFeed?.createdAt ?? nowMs,
  };

  feedsStore.put(nextFeed);

  if (incomingItems !== null) {
    const feedIndex = itemsStore.index("feedId");
    const existingItems = (await requestToPromise(feedIndex.getAll(feedId))) as ItemRecord[];
    const existingById = new Map<string, ItemRecord>();
    for (const item of existingItems) {
      existingById.set(item.id, item);
    }

    const updatedById = new Map<string, ItemRecord>(existingById);
    for (const incoming of incomingItems) {
      const id = itemKey(feedId, incoming.externalId);
      const previous = existingById.get(id);
      const merged: ItemRecord = {
        ...incoming,
        id,
        feedId,
        firstSeenAt: previous?.firstSeenAt ?? nowMs,
        readAt: previous?.readAt ?? null,
        savedAt: previous?.savedAt ?? null,
      };
      itemsStore.put(merged);
      updatedById.set(id, merged);
    }

    // Prune unsaved items beyond the newest MAX_UNSAVED_ITEMS_PER_FEED per feed.
    const unsaved = [...updatedById.values()]
      .filter((item) => item.savedAt === null)
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    if (unsaved.length > MAX_UNSAVED_ITEMS_PER_FEED) {
      for (const stale of unsaved.slice(MAX_UNSAVED_ITEMS_PER_FEED)) {
        itemsStore.delete(stale.id);
      }
    }
  }

  await done;
  return nextFeed;
}

export async function getFeed(db: IDBDatabase, feedId: string): Promise<FeedRecord | null> {
  const tx = db.transaction("feeds", "readonly");
  const done = txDone(tx);
  const result = (await requestToPromise(tx.objectStore("feeds").get(feedId))) as
    | FeedRecord
    | undefined;
  await done;
  return result ?? null;
}

export async function listFeeds(db: IDBDatabase): Promise<FeedRecord[]> {
  const tx = db.transaction("feeds", "readonly");
  const done = txDone(tx);
  const all = (await requestToPromise(tx.objectStore("feeds").getAll())) as FeedRecord[];
  await done;
  return all.sort((a, b) => a.title.localeCompare(b.title));
}

export interface ListItemsOptions {
  feedId?: string;
  unreadOnly?: boolean;
  savedOnly?: boolean;
  limit?: number;
}

export async function listItems(
  db: IDBDatabase,
  options: ListItemsOptions = {},
): Promise<ItemRecord[]> {
  const tx = db.transaction("items", "readonly");
  const done = txDone(tx);
  const store = tx.objectStore("items");
  const raw = (
    options.feedId
      ? await requestToPromise(store.index("feedId").getAll(options.feedId))
      : await requestToPromise(store.getAll())
  ) as ItemRecord[];
  await done;

  let filtered = raw;
  if (options.unreadOnly) filtered = filtered.filter((item) => item.readAt === null);
  if (options.savedOnly) filtered = filtered.filter((item) => item.savedAt !== null);
  filtered.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return options.limit !== undefined ? filtered.slice(0, options.limit) : filtered;
}

export async function markItemRead(
  db: IDBDatabase,
  id: string,
  read = true,
  nowMs = Date.now(),
): Promise<void> {
  const tx = db.transaction("items", "readwrite");
  const done = txDone(tx);
  const store = tx.objectStore("items");
  const existing = (await requestToPromise(store.get(id))) as ItemRecord | undefined;
  if (existing) {
    existing.readAt = read ? (existing.readAt ?? nowMs) : null;
    store.put(existing);
  }
  await done;
}

export async function toggleItemSaved(
  db: IDBDatabase,
  id: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const tx = db.transaction("items", "readwrite");
  const done = txDone(tx);
  const store = tx.objectStore("items");
  const existing = (await requestToPromise(store.get(id))) as ItemRecord | undefined;
  let saved = false;
  if (existing) {
    saved = existing.savedAt === null;
    existing.savedAt = saved ? nowMs : null;
    store.put(existing);
  }
  await done;
  return saved;
}

export async function removeFeed(db: IDBDatabase, feedId: string): Promise<void> {
  const tx = db.transaction(["feeds", "items"], "readwrite");
  const done = txDone(tx);
  tx.objectStore("feeds").delete(feedId);
  const itemsStore = tx.objectStore("items");
  const keys = await requestToPromise(itemsStore.index("feedId").getAllKeys(feedId));
  for (const key of keys) {
    itemsStore.delete(key);
  }
  await done;
}

export async function getSettings(db: IDBDatabase): Promise<ReaderSettings> {
  const tx = db.transaction("settings", "readonly");
  const done = txDone(tx);
  const store = tx.objectStore("settings");
  const [proxy, kinds] = (await Promise.all([
    requestToPromise(store.get("proxyBaseUrl")),
    requestToPromise(store.get("feedKindOverrides")),
  ])) as [SettingRecord | undefined, SettingRecord | undefined];
  await done;
  return {
    proxyBaseUrl: proxy?.value ?? "",
    feedKindOverrides: parseKindOverrides(kinds?.value),
  };
}

export async function setFeedKindOverride(
  db: IDBDatabase,
  feedId: string,
  kind: FeedKind | null,
): Promise<Record<string, FeedKind>> {
  const current = (await getSettings(db)).feedKindOverrides;
  const next: Record<string, FeedKind> = { ...current };
  if (kind === "news" || kind === "essay") next[feedId] = kind;
  else delete next[feedId];
  const tx = db.transaction("settings", "readwrite");
  const done = txDone(tx);
  tx.objectStore("settings").put({
    key: "feedKindOverrides",
    value: JSON.stringify(next),
  } satisfies SettingRecord);
  await done;
  return next;
}

export async function setProxyBaseUrl(db: IDBDatabase, value: string): Promise<void> {
  const cleaned = value.trim().replace(/\/+$/, "");
  const tx = db.transaction("settings", "readwrite");
  const done = txDone(tx);
  tx.objectStore("settings").put({ key: "proxyBaseUrl", value: cleaned } satisfies SettingRecord);
  await done;
}

export async function exportSubscriptionsJson(db: IDBDatabase): Promise<string> {
  const feeds = await listFeeds(db);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      feeds: feeds.map((f) => ({
        title: f.title,
        feedUrl: f.feedUrl,
        siteUrl: f.siteUrl,
      })),
    },
    null,
    2,
  );
}

export async function exportOpml(db: IDBDatabase): Promise<string> {
  const feeds = await listFeeds(db);
  const outlines = feeds.map((f) => {
    const title = escapeHTML(f.title || f.feedUrl);
    const xmlUrl = escapeHTML(f.feedUrl);
    const htmlUrl = f.siteUrl ? ` htmlUrl="${escapeHTML(f.siteUrl)}"` : "";
    return `      <outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlUrl}"${htmlUrl}/>`;
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<opml version="2.0">`,
    `  <head><title>Openband RSS Subscriptions</title></head>`,
    `  <body>`,
    ...outlines,
    `  </body>`,
    `</opml>`,
  ].join("\n");
}

export function parseOpmlUrls(opml: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const matches = opml.matchAll(/\bxmlUrl\s*=\s*(?:"([^"]+)"|'([^']+)')/gi);
  for (const match of matches) {
    const raw = (match[1] ?? match[2] ?? "").replace(/&amp;/g, "&").trim();
    const normalized = normalizeURL(raw);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      urls.push(normalized);
    }
  }
  return urls;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Non-fatal browser restriction.
  }
  return false;
}
