/** Lightweight client-side headline clustering & literal word-diff helpers for news RSS items. */
import type { NormalizedItem } from "./types.ts";

export interface ClusterableItem extends NormalizedItem {
  id: string;
  feedId: string;
  firstSeenAt: number;
  readAt: number | null;
  savedAt: number | null;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "has", "have",
  "how", "in", "into", "is", "it", "its", "may", "new", "not", "of", "on", "or", "out",
  "over", "says", "that", "the", "their", "this", "to", "up", "was", "what", "when", "why",
  "will", "with",
]);

export interface StoryCluster<T extends ClusterableItem = ClusterableItem> {
  id: string;
  title: string;
  leadItem: T;
  items: T[];
  sourceIds: string[];
  sourceCount: number;
  latestAt: number;
  earliestAt: number;
  topics: string[];
}

export interface DiffPart {
  text: string;
  distinct: boolean;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function headlineTokens(title: string): Set<string> {
  const tokens = new Set<string>();
  const matches = normalizeText(title).match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const word of matches) {
    if (word.length < 3 || STOP_WORDS.has(word)) continue;
    tokens.add(word);
  }
  return tokens;
}

function overlapScore(a: Set<string>, b: Set<string>): { shared: number; jaccard: number } {
  if (a.size === 0 || b.size === 0) return { shared: 0, jaccard: 0 };
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared++;
  }
  const union = a.size + b.size - shared;
  return { shared, jaccard: union > 0 ? shared / union : 0 };
}

function itemTimestamp(item: ClusterableItem): number {
  const ms = Date.parse(item.publishedAt);
  return Number.isFinite(ms) ? ms : item.firstSeenAt;
}

/**
 * Group news items from distinct feeds when headlines share enough distinctive terms.
 * Single-author essays should be filtered out before clustering.
 */
export function clusterNewsItems<T extends ClusterableItem>(items: T[]): StoryCluster<T>[] {
  const sorted = [...items].sort((a, b) => itemTimestamp(b) - itemTimestamp(a));
  const buckets: {
    tokens: Set<string>;
    items: T[];
    sourceIds: Set<string>;
    latestAt: number;
    earliestAt: number;
  }[] = [];

  for (const item of sorted) {
    const tokens = headlineTokens(item.title);
    const ts = itemTimestamp(item);
    let matched: (typeof buckets)[number] | null = null;
    let bestScore = 0;

    for (const bucket of buckets) {
      // Only cluster stories published within 72 hours of the bucket's latest report.
      if (Math.abs(bucket.latestAt - ts) > 72 * 3_600_000) continue;
      // Avoid merging two different articles from the exact same feed.
      if (bucket.sourceIds.has(item.feedId)) continue;
      const { shared, jaccard } = overlapScore(tokens, bucket.tokens);
      if (shared >= 3 || (shared >= 2 && jaccard >= 0.34)) {
        if (jaccard > bestScore) {
          bestScore = jaccard;
          matched = bucket;
        }
      }
    }

    if (matched) {
      matched.items.push(item);
      matched.sourceIds.add(item.feedId);
      matched.latestAt = Math.max(matched.latestAt, ts);
      matched.earliestAt = Math.min(matched.earliestAt, ts);
    } else {
      buckets.push({
        tokens,
        items: [item],
        sourceIds: new Set([item.feedId]),
        latestAt: ts,
        earliestAt: ts,
      });
    }
  }

  return buckets
    .map((bucket) => {
      const ordered = [...bucket.items].sort((a, b) => itemTimestamp(b) - itemTimestamp(a));
      const lead = ordered[0];
      const topicSet = new Set<string>();
      for (const entry of ordered) {
        for (const cat of entry.categories ?? []) {
          const clean = cat.trim();
          if (clean) topicSet.add(clean);
        }
      }
      return {
        id: lead.id,
        title: lead.title,
        leadItem: lead,
        items: ordered,
        sourceIds: [...bucket.sourceIds],
        sourceCount: bucket.sourceIds.size,
        latestAt: bucket.latestAt,
        earliestAt: bucket.earliestAt,
        topics: [...topicSet].slice(0, 4),
      } satisfies StoryCluster<T>;
    })
    .sort((a, b) => (b.sourceCount - a.sourceCount) || (b.latestAt - a.latestAt));
}

/** Highlight literal words present in `title` that do not appear in `referenceTitle`. */
export function distinctWordParts(title: string, referenceTitle: string): DiffPart[] {
  const refTokens = headlineTokens(referenceTitle);
  const parts = title.split(/([\p{L}\p{N}]+)/u);
  return parts.map((text, idx) => {
    if (idx % 2 !== 1) return { text, distinct: false };
    const clean = normalizeText(text);
    const isDistinct = clean.length >= 3 && !STOP_WORDS.has(clean) && !refTokens.has(clean);
    return { text, distinct: isDistinct };
  });
}
