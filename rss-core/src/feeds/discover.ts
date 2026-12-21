/** HTML <link rel="alternate"> feed autodiscovery + well-known fallback paths. */
import { Parser as HTMLParser } from "htmlparser2";
import type { DiscoveredFeed, FeedFormat } from "./types.ts";
import { normalizeURL, parseURL, validatePublicURL } from "./url.ts";

const FEED_TYPES: Record<string, FeedFormat> = {
  "application/rss+xml": "xml",
  "application/atom+xml": "xml",
  "application/xml": "xml",
  "text/xml": "xml",
  "application/feed+json": "json",
  "application/json": "json",
};

function isWordPressNoise(href: string, title: string): boolean {
  const lowerHref = href.toLowerCase();
  const lowerTitle = title.toLowerCase();
  return lowerHref.includes("/wp-json/") ||
    lowerHref.includes("oembed") ||
    lowerTitle.includes("oembed");
}

function scoreCandidate(url: string, title: string, format: FeedFormat, typeAttr: string): number {
  let score = 0;
  const lowerUrl = url.toLowerCase();
  const lowerTitle = title.toLowerCase();
  // Prefer dedicated feed MIME types over generic application/json.
  if (typeAttr === "application/rss+xml" || typeAttr === "application/atom+xml") score += 20;
  else if (typeAttr === "application/feed+json") score += 18;
  else if (format === "xml") score += 10;
  else score += 5;

  // Deprioritize comments feeds so primary article feeds always rank first.
  if (/\/comments\/feed\b|commentsfeed|comments\.xml/i.test(lowerUrl) || /\bcomments?\s+feed\b/i.test(lowerTitle)) {
    score -= 30;
  }
  // Slightly prefer concise top-level /feed endpoints.
  if (/\/feed\/?$/i.test(lowerUrl)) score += 6;
  return score;
}

export function discoverFeedLinks(
  htmlHead: string,
  pageUrl: string,
): DiscoveredFeed[] {
  let baseUrl = pageUrl;
  let inHead = true;
  const candidates: Array<DiscoveredFeed & { score: number }> = [];
  const seen = new Set<string>();

  const parser = new HTMLParser(
    {
      onopentag(tag, attrs) {
        if (tag === "body") {
          inHead = false;
          return;
        }
        if (!inHead) return;
        if (tag === "base" && attrs.href) {
          const resolvedBase = parseURL(attrs.href, pageUrl);
          if (resolvedBase) baseUrl = resolvedBase.href;
          return;
        }
        if (tag !== "link") return;
        const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
        if (!rel.includes("alternate")) return;
        const rawType = (attrs.type ?? "").toLowerCase().split(";")[0].trim();
        const format = FEED_TYPES[rawType];
        if (!format) return;
        const rawHref = (attrs.href ?? "").trim();
        const title = (attrs.title ?? "").trim().slice(0, 120);
        if (!rawHref || isWordPressNoise(rawHref, title)) return;
        const resolved = normalizeURL(rawHref, baseUrl);
        if (!resolved || isWordPressNoise(resolved, title) || seen.has(resolved)) {
          return;
        }
        seen.add(resolved);
        candidates.push({
          url: resolved,
          title,
          format,
          score: scoreCandidate(resolved, title, format, rawType),
        });
      },
    },
    { decodeEntities: true },
  );

  parser.end(htmlHead);
  candidates.sort((a, b) => b.score - a.score);
  return candidates.map(({ url, title, format }) => ({ url, title, format }));
}

/** At most 3 well-known feed paths to probe when HTML <head> has no <link rel="alternate">. */
export function fallbackFeedPaths(pageUrl: string): string[] {
  const parsed = validatePublicURL(pageUrl);
  if (!parsed) return [];
  const origin = parsed.origin;
  const candidates: string[] = [];
  const trimmedPath = parsed.pathname.replace(/\/+$/, "");

  if (trimmedPath && trimmedPath !== "/") {
    candidates.push(`${origin}${trimmedPath}/feed`);
  }
  candidates.push(`${origin}/feed`); // Covers all Substack custom domains & WordPress/Ghost
  candidates.push(`${origin}/feed.xml`);
  candidates.push(`${origin}/rss.xml`);

  const unique: string[] = [];
  for (const url of candidates) {
    if (!unique.includes(url)) unique.push(url);
    if (unique.length >= 3) break;
  }
  return unique;
}
