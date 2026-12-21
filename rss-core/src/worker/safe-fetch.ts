/** SSRF-safe public fetch wrapper using standard Fetch (redirect: "manual") + streaming byte cap. */
import type { FeedErrorCode } from "../feeds/types.ts";
import { addressHost, isPublicIP, validatePublicURL } from "../feeds/url.ts";

export const FEED_MAX_BYTES = 4 * 1024 * 1024;
export const DISCOVER_MAX_BYTES = 128 * 1024;
export const PROBE_MAX_BYTES = 4 * 1024;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_REDIRECT_HOPS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PERMANENT_REDIRECTS = new Set([301, 308]);

export type DnsGuard = (host: string) => Promise<string[]>;

export interface SafeFetchOptions {
  accept?: string;
  userAgent?: string;
  timeoutMs?: number;
  maxBytes?: number;
  partial?: boolean;
  fetchImpl?: typeof fetch;
  dnsGuard?: DnsGuard;
}

export interface SafeFetchResult {
  status: number;
  headers: Headers;
  body: Uint8Array;
  finalUrl: string;
  permanentUrl: string | null;
}

export class UpstreamError extends Error {
  readonly code: FeedErrorCode;
  readonly status: number;
  readonly upstreamStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: FeedErrorCode,
    status: number,
    message: string,
    extra: { upstreamStatus?: number; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "UpstreamError";
    this.code = code;
    this.status = status;
    this.upstreamStatus = extra.upstreamStatus;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

export function parseRetryAfter(header: string | null, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Number.isFinite(secs) && secs > 0 ? Math.min(secs, 300) : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    const delta = Math.ceil((timestamp - nowMs) / 1000);
    return delta > 0 ? Math.min(delta, 300) : undefined;
  }
  return undefined;
}

async function readStreamLimited(
  response: Response,
  maxBytes: number,
  partial: boolean,
): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const declaredLength = response.headers.get("content-length");
  if (!partial && declaredLength && /^\d+$/.test(declaredLength.trim())) {
    if (Number(declaredLength.trim()) > maxBytes) {
      await response.body.cancel().catch(() => {});
      throw new UpstreamError(
        "feed_too_large",
        413,
        `Upstream response exceeds ${maxBytes} bytes.`,
      );
    }
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        if (partial) {
          const remaining = maxBytes - total;
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            total += remaining;
          }
          await reader.cancel().catch(() => {});
          break;
        }
        await reader.cancel().catch(() => {});
        throw new UpstreamError(
          "feed_too_large",
          413,
          `Upstream response exceeds ${maxBytes} bytes.`,
        );
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function safePublicFetch(
  inputUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? FEED_MAX_BYTES;
  const partial = options.partial ?? false;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let currentUrl = validatePublicURL(inputUrl);
  if (!currentUrl) {
    clearTimeout(timer);
    throw new UpstreamError(
      "invalid_url",
      400,
      "URL must be a public http(s) address without credentials or custom ports.",
    );
  }

  let hopCount = 0;
  let allPermanent = true;

  try {
    for (let attempt = 0; attempt <= MAX_REDIRECT_HOPS; attempt++) {
      if (options.dnsGuard) {
        const host = addressHost(currentUrl);
        const addresses = await options.dnsGuard(host);
        if (addresses.length === 0 || !addresses.every(isPublicIP)) {
          throw new UpstreamError(
            "invalid_url",
            400,
            "Host resolved to a non-public IP address.",
          );
        }
      }

      let response: Response;
      try {
        response = await fetchFn(currentUrl.href, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            Accept: options.accept ??
              "application/atom+xml, application/rss+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.1",
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent": options.userAgent ?? "LocalRSS/1.0",
          },
        });
      } catch (err) {
        if (controller.signal.aborted) {
          throw new UpstreamError("upstream_timeout", 504, "Upstream request timed out.");
        }
        const message = err instanceof Error ? err.message : "Upstream fetch failed.";
        throw new UpstreamError("upstream_network_error", 502, message);
      }

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location) {
        await response.body?.cancel().catch(() => {});
        if (attempt >= MAX_REDIRECT_HOPS) {
          throw new UpstreamError("too_many_redirects", 502, "Too many redirects.");
        }
        const nextUrl = validatePublicURL(location, currentUrl.href);
        if (!nextUrl) {
          throw new UpstreamError(
            "invalid_url",
            400,
            "Redirect target must be a public http(s) address.",
          );
        }
        hopCount++;
        if (!PERMANENT_REDIRECTS.has(response.status)) allPermanent = false;
        currentUrl = nextUrl;
        continue;
      }

      if (response.headers.get("cf-mitigated")?.toLowerCase() === "challenge") {
        await response.body?.cancel().catch(() => {});
        throw new UpstreamError(
          "upstream_challenged",
          502,
          "Upstream host presented a bot challenge.",
          { upstreamStatus: response.status },
        );
      }

      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => {});
        throw new UpstreamError(
          "upstream_http_error",
          502,
          `Upstream host returned HTTP ${response.status}.`,
          {
            upstreamStatus: response.status,
            retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
          },
        );
      }

      let body: Uint8Array;
      try {
        body = await readStreamLimited(response, maxBytes, partial);
      } catch (err) {
        if (err instanceof UpstreamError) throw err;
        if (controller.signal.aborted) {
          throw new UpstreamError("upstream_timeout", 504, "Upstream body read timed out.");
        }
        throw new UpstreamError(
          "upstream_network_error",
          502,
          err instanceof Error ? err.message : "Failed reading upstream body.",
        );
      }

      return {
        status: response.status,
        headers: response.headers,
        body,
        finalUrl: currentUrl.href,
        permanentUrl: hopCount > 0 && allPermanent ? currentUrl.href : null,
      };
    }

    throw new UpstreamError("too_many_redirects", 502, "Too many redirects.");
  } finally {
    clearTimeout(timer);
  }
}
