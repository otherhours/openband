type Provider = "Archive.today" | "Wayback Machine";
type Outcome = "miss" | "timeout" | "unavailable";
export type ArchiveResult =
  | { status: "found"; url: string; provider: Provider }
  | { status: Outcome };

const TODAY_HOSTS = new Set([
  "archive.today",
  "archive.ph",
  "archive.is",
  "archive.li",
  "archive.vn",
  "archive.fo",
  "archive.md",
  "www.archive.today",
  "www.archive.ph",
  "www.archive.is",
]);
const WAYBACK_HOSTS = new Set(["archive.org", "www.archive.org"]);
const WAYBACK_REPLAY_HOSTS = new Set(["web.archive.org"]);
const RESERVED_PATHS = new Set([
  "newest",
  "search",
  "submit",
  "captcha",
  "about",
  "donate",
  "contact",
  "timemap",
  "index",
  "login",
  "logout",
  "privacy",
  "policy",
  "terms",
  "support",
  "status",
]);
const TRACKERS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "oc",
  "cmpid",
  "guccounter",
  "gaa_at",
  "gaa_n",
  "gaa_ts",
  "gaa_sig",
  "ito",
  "at_medium",
  "at_campaign",
  "at_link_id",
]);
const UNAVAILABLE = { status: "unavailable" } as const;
const MISS = { status: "miss" } as const;

function webURL(value: string): URL | null {
  if (/[\\\r\n\t]/.test(value)) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username && !url.password && !url.port
      ? url
      : null;
  } catch {
    return null;
  }
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function targetKey(value: string): string | null {
  const url = webURL(value) ?? webURL(decode(value));
  if (!url) return null;
  const query = new URLSearchParams(url.search);
  for (const name of [...query.keys()]) {
    if (
      name.toLowerCase().startsWith("utm_") || TRACKERS.has(name.toLowerCase())
    ) {
      query.delete(name);
    }
  }
  query.sort();
  const path = url.pathname.replace(/%[\da-f]{2}/gi, (encoded) => {
    const character = decode(encoded);
    return /^[a-z\d.~_-]$/i.test(character) ? character : encoded.toUpperCase();
  });
  return JSON.stringify([
    url.hostname.replace(/^www\./, "").replace(/\.$/, ""),
    path.replace(/\/+$/, ""),
    query.toString(),
  ]);
}

function sameTarget(captured: string, publisher: URL): boolean {
  return targetKey(captured) === targetKey(publisher.href);
}

export function isArchiveHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  return [...TODAY_HOSTS, ...WAYBACK_HOSTS].some((candidate) =>
    normalized === candidate || normalized.endsWith(`.${candidate}`)
  );
}

export function sameArchiveTarget(
  captured: string,
  publisher: string,
): boolean {
  const url = webURL(publisher);
  return !!url && sameTarget(captured, url);
}

export function snapshotAddress(value: string): {
  hosts: ReadonlySet<string>;
  original: string | null;
} | null {
  const url = webURL(value);
  if (!url || url.protocol !== "https:") return null;
  const wayback = WAYBACK_REPLAY_HOSTS.has(url.hostname);
  if (!wayback && !TODAY_HOSTS.has(url.hostname)) return null;

  const dated =
    (wayback
      ? /^\/web\/\d{14}(?:[a-z_]+)?\/(.+)$/
      : /^\/(?:\d{8,14}|\d{4}\.\d{2}\.\d{2}(?:-\d{2}\.\d{2}\.\d{2})?)\/(.+)$/)
      .exec(url.pathname);
  if (dated) {
    const target = dated[1] + url.search;
    const original = webURL(target) ?? webURL(decode(target));
    if (original) {
      return {
        hosts: wayback ? WAYBACK_REPLAY_HOSTS : TODAY_HOSTS,
        original: original.href,
      };
    }
  }
  const short = /^\/(\w{5,12})\/?$/.exec(url.pathname);
  if (!wayback && short && !RESERVED_PATHS.has(short[1].toLowerCase())) {
    return { hosts: TODAY_HOSTS, original: null };
  }
  return null;
}

function secureURL(url: URL): string {
  // Keep any nested publisher protocol and query intact.
  return `https://${url.host}${url.pathname}${url.search}`;
}

async function boundedText(
  response: Response,
  limit: number,
  prefixOnly: boolean,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = limit;
  let result = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return result + decoder.decode();
      if (!prefixOnly && value.length > remaining) {
        throw new Error("Archive response exceeded its size limit");
      }
      const portion = value.subarray(0, remaining);
      result += decoder.decode(portion, { stream: true });
      remaining -= portion.length;
      if (prefixOnly && !remaining) return result + decoder.decode();
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function fetchArchive(
  fetcher: typeof fetch,
  endpoint: URL,
  allowedHosts: ReadonlySet<string>,
  timeout: number,
  limit: number,
  prefixOnly = false,
) {
  let url = endpoint;
  const signal = AbortSignal.timeout(timeout);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (
      url.protocol !== "https:" || !allowedHosts.has(url.hostname) ||
      url.port || url.username || url.password
    ) {
      throw new Error("Invalid archive redirect");
    }
    const response = await fetcher(url, { redirect: "manual", signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      const location = response.headers.get("location");
      if (!location) throw new Error("Invalid archive redirect");
      url = new URL(location, url);
      continue;
    }
    const body = await boundedText(response, limit, prefixOnly);
    return {
      status: response.status,
      headers: response.headers,
      body,
      url,
      redirects,
    };
  }
  throw new Error("Too many archive redirects");
}

async function today(
  publisher: URL,
  fetcher: typeof fetch,
): Promise<ArchiveResult> {
  const nested = encodeURIComponent(publisher.href).replace(
    /%(3A|2F|25)/g,
    decode,
  );
  const reply = await fetchArchive(
    fetcher,
    new URL(`https://archive.today/newest/${nested}`),
    TODAY_HOSTS,
    5_000,
    160_000,
    true,
  );
  if (
    reply.headers.get("cf-mitigated") === "challenge" ||
    /<title\b[^>]*>[^<]*(captcha|just a moment|access denied)/i.test(reply.body)
  ) {
    return UNAVAILABLE;
  }
  if (reply.status === 404 || reply.status === 410) return MISS;
  if (reply.status !== 200) return UNAVAILABLE;

  // Archive.today issues a short archive URL after resolving /newest/<url>.
  const short = /^\/(\w{5,12})\/?$/.exec(reply.url.pathname);
  if (reply.redirects && short && !RESERVED_PATHS.has(short[1].toLowerCase())) {
    return {
      status: "found",
      url: secureURL(reply.url),
      provider: "Archive.today",
    };
  }
  const dated =
    /^\/(?:\d{8,14}|\d{4}\.\d{2}\.\d{2}(?:-\d{2}\.\d{2}\.\d{2})?)\/(.+)$/
      .exec(reply.url.pathname);
  if (dated && sameTarget(dated[1] + reply.url.search, publisher)) {
    return {
      status: "found",
      url: secureURL(reply.url),
      provider: "Archive.today",
    };
  }
  if (
    reply.url.pathname.startsWith("/newest/") &&
    /\b(no results found|no snapshots found|no archived pages)\b/i.test(
      reply.body,
    )
  ) {
    return MISS;
  }
  return UNAVAILABLE;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function wayback(
  publisher: URL,
  fetcher: typeof fetch,
): Promise<ArchiveResult> {
  const endpoint = new URL("https://archive.org/wayback/available");
  endpoint.searchParams.set("url", publisher.href);
  const reply = await fetchArchive(
    fetcher,
    endpoint,
    WAYBACK_HOSTS,
    6_000,
    400_000,
  );
  if (reply.status !== 200) return UNAVAILABLE;

  const result: unknown = JSON.parse(reply.body);
  if (!isRecord(result) || !isRecord(result.archived_snapshots)) {
    return UNAVAILABLE;
  }
  if (!Object.keys(result.archived_snapshots).length) return MISS;
  const closest = result.archived_snapshots.closest;
  if (
    !isRecord(closest) || closest.available !== true ||
    String(closest.status) !== "200" || typeof closest.url !== "string"
  ) {
    return UNAVAILABLE;
  }
  const capture = webURL(closest.url);
  if (!capture || capture.hostname !== "web.archive.org") return UNAVAILABLE;
  const match = /^\/web\/\d{14}(?:[a-z_]+)?\/(.+)$/.exec(capture.pathname);
  if (!match || !sameTarget(match[1] + capture.search, publisher)) {
    return UNAVAILABLE;
  }
  return {
    status: "found",
    url: secureURL(capture),
    provider: "Wayback Machine",
  };
}

export async function lookup(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<ArchiveResult> {
  const publisher = webURL(url);
  if (
    !publisher || !publisher.hostname.includes(".") ||
    publisher.href.length > 4_096
  ) {
    return UNAVAILABLE;
  }
  publisher.hash = "";
  const outcomes: Outcome[] = [];
  for (const search of [today, wayback]) {
    try {
      const result = await search(publisher, fetcher);
      if (result.status === "found") return result;
      outcomes.push(result.status);
    } catch (error) {
      outcomes.push(
        error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "unavailable",
      );
    }
  }
  if (outcomes.every((status) => status === "miss")) return MISS;
  return outcomes.includes("timeout") ? { status: "timeout" } : UNAVAILABLE;
}
