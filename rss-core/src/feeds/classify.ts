/** Classify RSS/Atom/JSON feeds as multi-outlet news reporting vs single-author essays (Substack, etc.). */

export type FeedKind = "news" | "essay";

const ESSAY_HOSTS = /(?:^|\.)(?:substack\.com|beehiiv\.com|buttondown\.com|buttondown\.email|ghost\.io|bearblog\.dev|micro\.blog|svbtle\.com|paragraph\.xyz)$/i;
const ESSAY_SUBDOMAIN = /^(?:newsletter|letters|notes|essays|blog|dispatch)\./i;
const ESSAY_TITLE_HINT = /\b(?:substack|newsletter|essays|field notes|dispatch(?:es)?)\b/i;

export function detectFeedKind(feedUrl: string, title = ""): FeedKind {
  try {
    const parsed = new URL(feedUrl);
    if (ESSAY_HOSTS.test(parsed.hostname)) return "essay";
    if (ESSAY_SUBDOMAIN.test(parsed.hostname)) return "essay";
  } catch {
    // Fall through to title heuristic if URL is malformed.
  }
  if (title && ESSAY_TITLE_HINT.test(title)) return "essay";
  return "news";
}

export function resolveFeedKind(
  feedId: string,
  feedUrl: string,
  title: string,
  overrides: Record<string, FeedKind>,
): FeedKind {
  const manual = overrides[feedId] ?? overrides[feedUrl];
  if (manual === "news" || manual === "essay") return manual;
  return detectFeedKind(feedUrl, title);
}

export function parseKindOverrides(raw: string | undefined): Record<string, FeedKind> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, FeedKind> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (val === "news" || val === "essay") out[key] = val;
    }
    return out;
  } catch {
    return {};
  }
}
