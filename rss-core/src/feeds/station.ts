/** Stateless URL-fragment (#v1.) station pack serializer using built-in deflate-raw. */
import type { NormalizedFeed } from "./types.ts";
import { normalizeURL, validatePublicURL } from "./url.ts";

export const STATION_PREFIX = "#v1.";
export const MAX_STATION_ENCODED_LEN = 4096;
export const MAX_STATION_DECOMPRESSED_BYTES = 16 * 1024;
export const MAX_STATION_FEEDS = 60;
export const MAX_STATION_TITLE_LEN = 80;
export const SAFE_SHARE_URL_LEN = 2000;

const SUBSTACK_SUFFIX = ".substack.com/feed";
const SUBSTACK_TOKEN = "~s";

export interface StationPack {
  title: string;
  feeds: string[];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function compactUrl(normalized: string): string {
  let value = normalized;
  if (value.startsWith("https://")) {
    value = value.slice("https://".length);
  }
  if (value.endsWith(SUBSTACK_SUFFIX)) {
    value = value.slice(0, -SUBSTACK_SUFFIX.length) + SUBSTACK_TOKEN;
  }
  return value;
}

function expandUrl(compact: string): string {
  let value = compact.trim();
  if (!value) return "";
  if (value.endsWith(SUBSTACK_TOKEN)) {
    value = value.slice(0, -SUBSTACK_TOKEN.length) + SUBSTACK_SUFFIX;
  }
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)) {
    value = "https://" + value;
  }
  return normalizeURL(value);
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const payload = input.buffer.slice(
    input.byteOffset,
    input.byteOffset + input.byteLength,
  ) as ArrayBuffer;
  await writer.write(new Uint8Array(payload));
  await writer.close();
  const compressed = new Response(stream.readable).arrayBuffer();
  return new Uint8Array(await compressed);
}

async function inflateRawLimited(
  input: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const payload = input.buffer.slice(
    input.byteOffset,
    input.byteOffset + input.byteLength,
  ) as ArrayBuffer;
  // Ignore write abort errors triggered when reader cancels on zip-bomb overflow.
  const writePromise = writer.write(new Uint8Array(payload))
    .then(() => writer.close())
    .catch(() => {});

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
    await writePromise;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function sanitizeStationFeeds(rawUrls: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawUrls) {
    if (typeof raw !== "string") continue;
    const expanded = expandUrl(raw);
    if (!expanded || !validatePublicURL(expanded) || seen.has(expanded)) continue;
    seen.add(expanded);
    out.push(expanded);
    if (out.length >= MAX_STATION_FEEDS) break;
  }
  return out;
}

export async function encodeStation(pack: StationPack): Promise<string> {
  const title = (pack.title ?? "").trim().slice(0, MAX_STATION_TITLE_LEN);
  const feeds = sanitizeStationFeeds(pack.feeds).map(compactUrl);
  const json = JSON.stringify([title, feeds]);
  const compressed = await deflateRaw(new TextEncoder().encode(json));
  return `${STATION_PREFIX}${bytesToBase64Url(compressed)}`;
}

export async function decodeStation(hash: string): Promise<StationPack | null> {
  if (!hash || !hash.startsWith(STATION_PREFIX)) return null;
  const encoded = hash.slice(STATION_PREFIX.length);
  if (!encoded || encoded.length > MAX_STATION_ENCODED_LEN) return null;

  const bytes = base64UrlToBytes(encoded);
  if (!bytes) return null;

  const inflated = await inflateRawLimited(bytes, MAX_STATION_DECOMPRESSED_BYTES);
  if (!inflated) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(inflated));
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [rawTitle, rawFeeds] = parsed;
  if (typeof rawTitle !== "string" || !Array.isArray(rawFeeds)) return null;

  const feeds = sanitizeStationFeeds(rawFeeds);
  if (feeds.length === 0) return null;

  return {
    title: rawTitle.trim().slice(0, MAX_STATION_TITLE_LEN) || "Shared station",
    feeds,
  };
}

export async function buildStationShareUrl(
  origin: string,
  pathname: string,
  pack: StationPack,
): Promise<{ url: string; hash: string; length: number; feedCount: number; overSafeLength: boolean }> {
  const cleanFeeds = sanitizeStationFeeds(pack.feeds);
  const hash = await encodeStation({ title: pack.title, feeds: cleanFeeds });
  const url = `${origin}${pathname}${hash}`;
  return {
    url,
    hash,
    length: url.length,
    feedCount: cleanFeeds.length,
    overSafeLength: url.length > SAFE_SHARE_URL_LEN,
  };
}

export type TransientFeedLoad =
  | { feedUrl: string; ok: true; feed: NormalizedFeed }
  | { feedUrl: string; ok: false; errorCode: string; errorMessage: string };
