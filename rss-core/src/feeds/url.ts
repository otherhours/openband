/** Portable URL validation, SSRF host checks, and tracker-parameter stripping (zero Node/Deno imports). */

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

const NON_PUBLIC_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "invalid",
  "test",
  "onion",
  "home.arpa",
];

const WRAPPERS = new Set([
  "news.google.com",
  "news.yahoo.com",
  "smartnews.com",
  "flipboard.com",
  "l.smartnews.com",
  "feedproxy.google.com",
  "r.smartnews.com",
  "l.facebook.com",
  "feedburner.com",
  "link.reuters.com",
  "rss.app",
  "t.co",
  "nyti.ms",
  "bit.ly",
  "trib.al",
]);

const PUBLISHER_NAMES: Record<string, string> = {
  "bbc.co.uk": "BBC News",
  "bbc.com": "BBC News",
  "bbci.co.uk": "BBC News",
  "theguardian.com": "The Guardian",
  "aljazeera.com": "Al Jazeera",
  "npr.org": "NPR",
  "pbs.org": "PBS News",
  "nytimes.com": "The New York Times",
  "arstechnica.com": "Ars Technica",
  "wired.com": "Wired",
  "nasa.gov": "NASA",
  "eff.org": "EFF",
};

const NON_PUBLIC_V4: [number, number][] = [
  [0x00000000, 8], // 0.0.0.0/8
  [0x0a000000, 8], // 10.0.0.0/8
  [0x64400000, 10], // 100.64.0.0/10 (CGNAT)
  [0x7f000000, 8], // 127.0.0.0/8
  [0xa9fe0000, 16], // 169.254.0.0/16 (link-local / cloud metadata)
  [0xac100000, 12], // 172.16.0.0/12
  [0xc0000000, 24], // 192.0.0.0/24
  [0xc0000200, 24], // 192.0.2.0/24
  [0xc0586300, 24], // 192.88.99.0/24
  [0xc0a80000, 16], // 192.168.0.0/16
  [0xc6120000, 15], // 198.18.0.0/15
  [0xc6336400, 24], // 198.51.100.0/24
  [0xcb007100, 24], // 203.0.113.0/24
  [0xe0000000, 3], // 224.0.0.0/3 (multicast + reserved)
];

function isIPv4(input: string): boolean {
  const parts = input.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false;
    if (Number(part) > 255) return false;
  }
  return true;
}

function parseIPv6Hextets(input: string): number[] | null {
  if (!input || input.includes("%")) return null;
  const halves = input.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part: string, allowTrailingV4: boolean): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (allowTrailingV4 && i === tokens.length - 1 && token.includes(".")) {
        if (!isIPv4(token)) return null;
        const octets = token.split(".").map(Number);
        out.push(((octets[0] << 8) | octets[1]) >>> 0);
        out.push(((octets[2] << 8) | octets[3]) >>> 0);
      } else if (/^[0-9a-fA-F]{1,4}$/.test(token)) {
        out.push(Number.parseInt(token, 16));
      } else {
        return null;
      }
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parsePart(halves[0], true);
    return groups && groups.length === 8 ? groups : null;
  }
  const left = parsePart(halves[0], false);
  const right = parsePart(halves[1], true);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isIP(input: string): 0 | 4 | 6 {
  if (isIPv4(input)) return 4;
  if (parseIPv6Hextets(input) !== null) return 6;
  return 0;
}

export function isPublicIP(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = address.split(".").reduce(
      (result, piece) => ((result << 8) | Number(piece)) >>> 0,
      0,
    );
    return NON_PUBLIC_V4.every(([start, mask]) =>
      (value >>> (32 - mask)) !== (start >>> (32 - mask))
    );
  }
  if (family !== 6) return false;
  const hextets = parseIPv6Hextets(address);
  if (!hextets) return false;
  const [hi, lo] = hextets;
  // Require global unicast (2000::/3) and exclude special-use/tunneling prefixes.
  return hi >= 0x2000 && hi < 0x4000 &&
    hi !== 0x2002 &&
    !(hi === 0x3fff && lo < 0x1000) &&
    !(hi === 0x2001 && (lo < 0x200 || lo === 0xdb8));
}

export function addressHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

export function possiblePublicHost(host: string): boolean {
  if (isIP(host)) return isPublicIP(host);
  const name = host.toLowerCase();
  // Reject numeric-only single-label or decimal/hex/octal IPv4 obfuscations
  // (WHATWG URL already normalizes most of these, e.g., 2130706433 -> 127.0.0.1).
  return name.includes(".") &&
    !NON_PUBLIC_SUFFIXES.some((suffix) =>
      name === suffix || name.endsWith("." + suffix)
    );
}

export function parseURL(input: string, base?: string): URL | null {
  const source = input.trim();
  if (!source) return null;
  for (const character of source) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127 || character === "\\") return null;
  }
  try {
    const url = new URL(source, base || undefined);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password ||
      (url.port && url.port !== "80" && url.port !== "443")
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function validatePublicURL(input: string, base?: string): URL | null {
  const url = parseURL(input, base);
  if (!url) return null;
  if (!possiblePublicHost(addressHost(url))) return null;
  if (url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  return url;
}

export function normalizeURL(input: string, base?: string): string {
  const url = validatePublicURL(input, base);
  if (!url) return "";
  for (const name of new Set(url.searchParams.keys())) {
    const key = name.toLowerCase();
    if (key.startsWith("utm_") || TRACKERS.has(key)) {
      url.searchParams.delete(name);
    }
  }
  url.hash = "";
  return url.href;
}

/** Prepend https:// for bare domains (e.g., "platformer.news" -> "https://platformer.news/"). */
export function coerceInputUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed)) {
    return normalizeURL(trimmed);
  }
  if (trimmed.startsWith("//")) {
    return normalizeURL("https:" + trimmed);
  }
  return normalizeURL("https://" + trimmed);
}

export function domain(url: string): string {
  if (!url) return "";
  try {
    return addressHost(new URL(url)).replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function isWrapper(url: string): boolean {
  const host = domain(url);
  return WRAPPERS.has(host) || host.endsWith(".feedburner.com");
}

export function publisherName(host: string): string | undefined {
  const known = Object.keys(PUBLISHER_NAMES).find((candidate) =>
    candidate === host || host.endsWith("." + candidate)
  );
  return known ? PUBLISHER_NAMES[known] : undefined;
}
