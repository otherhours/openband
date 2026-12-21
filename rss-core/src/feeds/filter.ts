/** Pure client-side topic (RSS <category>) and keyword filtering helpers. */
import type { NormalizedItem } from "./types.ts";

export interface TopicOption {
  /** Normalized lowercase key for matching. */
  key: string;
  /** Display label preserving the most common capitalization from feed items. */
  label: string;
  /** Count of matching items (used for ranking only, never rendered as noisy badges). */
  count: number;
}

export function collectTopicOptions(
  items: readonly Pick<NormalizedItem, "categories">[],
  maxTopics = 12,
): TopicOption[] {
  const counts = new Map<string, { count: number; labels: Map<string, number> }>();

  for (const item of items) {
    const seenInItem = new Set<string>();
    for (const raw of item.categories) {
      const label = raw.trim().replace(/\s+/g, " ");
      if (!label) continue;
      const key = label.toLowerCase();
      if (seenInItem.has(key)) continue;
      seenInItem.add(key);

      let bucket = counts.get(key);
      if (!bucket) {
        bucket = { count: 0, labels: new Map() };
        counts.set(key, bucket);
      }
      bucket.count++;
      bucket.labels.set(label, (bucket.labels.get(label) ?? 0) + 1);
    }
  }

  const options: TopicOption[] = [];
  for (const [key, bucket] of counts) {
    let bestLabel = key;
    let bestFreq = -1;
    for (const [label, freq] of bucket.labels) {
      if (freq > bestFreq) {
        bestLabel = label;
        bestFreq = freq;
      }
    }
    options.push({ key, label: bestLabel, count: bucket.count });
  }

  options.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return options.slice(0, Math.max(0, maxTopics));
}

export function filterItemsByTopicAndQuery<
  T extends Pick<
    NormalizedItem,
    "title" | "excerpt" | "publisher" | "author" | "categories"
  >,
>(
  items: readonly T[],
  selectedTopicKeys: ReadonlySet<string>,
  rawQuery: string,
): T[] {
  const query = rawQuery.trim().toLowerCase();
  const hasTopics = selectedTopicKeys.size > 0;
  if (!hasTopics && !query) return [...items];

  const terms = query ? query.split(/\s+/).filter(Boolean) : [];

  return items.filter((item) => {
    if (hasTopics) {
      const matchesTopic = item.categories.some((cat) =>
        selectedTopicKeys.has(cat.trim().replace(/\s+/g, " ").toLowerCase())
      );
      if (!matchesTopic) return false;
    }

    if (terms.length > 0) {
      const haystack = [
        item.title,
        item.excerpt,
        item.publisher,
        item.author ?? "",
        ...item.categories,
      ]
        .join(" ")
        .toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
    }

    return true;
  });
}
