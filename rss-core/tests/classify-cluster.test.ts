import { describe, expect, it } from "vitest";
import type { ItemRecord } from "../src/client/db.ts";
import { detectFeedKind, parseKindOverrides, resolveFeedKind } from "../src/feeds/classify.ts";
import { clusterNewsItems, distinctWordParts } from "../src/feeds/cluster.ts";

function makeItem(overrides: Partial<ItemRecord>): ItemRecord {
  return {
    id: overrides.id ?? "item-1",
    feedId: overrides.feedId ?? "feed-a",
    externalId: overrides.externalId ?? overrides.id ?? "item-1",
    url: overrides.url ?? "https://example.org/story",
    title: overrides.title ?? "Default headline",
    author: overrides.author ?? null,
    publisher: overrides.publisher ?? "Example",
    domain: overrides.domain ?? "example.org",
    excerpt: overrides.excerpt ?? "",
    bodyHtml: overrides.bodyHtml ?? "",
    image: overrides.image ?? "",
    categories: overrides.categories ?? [],
    publishedAt: overrides.publishedAt ?? "2026-12-21T10:00:00Z",
    isTruncated: overrides.isTruncated ?? false,
    firstSeenAt: overrides.firstSeenAt ?? Date.parse("2026-12-21T10:00:00Z"),
    readAt: overrides.readAt ?? null,
    savedAt: overrides.savedAt ?? null,
  };
}

describe("feed kind classification", () => {
  it("auto-detects Substack, Beehiiv, and newsletter subdomains as essay", () => {
    expect(detectFeedKind("https://constructionphysics.substack.com/feed")).toBe("essay");
    expect(detectFeedKind("https://citynotes.beehiiv.com/feed")).toBe("essay");
    expect(detectFeedKind("https://newsletter.gamediscover.co/feed")).toBe("essay");
    expect(detectFeedKind("https://feeds.arstechnica.com/arstechnica/index", "Ars Technica")).toBe("news");
    expect(detectFeedKind("https://www.quantamagazine.org/feed/", "Quanta Magazine")).toBe("news");
  });

  it("respects manual overrides stored in settings", () => {
    const overrides = parseKindOverrides(JSON.stringify({ "feed-1": "essay", "feed-2": "invalid" }));
    expect(overrides).toEqual({ "feed-1": "essay" });
    expect(resolveFeedKind("feed-1", "https://example.org/rss", "News Daily", overrides)).toBe("essay");
    expect(resolveFeedKind("feed-3", "https://notes.substack.com/feed", "Notes", overrides)).toBe("essay");
  });
});

describe("client-side headline clustering", () => {
  it("clusters matching headlines from separate feeds and keeps distinct stories separate", () => {
    const clusters = clusterNewsItems([
      makeItem({
        id: "1",
        feedId: "ars",
        publisher: "Ars Technica",
        title: "NASA telescope detects oxygen and methane signatures on exoplanet",
      }),
      makeItem({
        id: "2",
        feedId: "quanta",
        publisher: "Quanta Magazine",
        title: "Astronomers confirm telescope methane and oxygen signatures on distant exoplanet",
        publishedAt: "2026-12-21T11:00:00Z",
      }),
      makeItem({
        id: "3",
        feedId: "ars",
        publisher: "Ars Technica",
        title: "Linux kernel adds new memory scheduler for large servers",
      }),
    ]);

    expect(clusters).toHaveLength(2);
    expect(clusters[0].sourceCount).toBe(2);
    expect(clusters[0].items.map((i) => i.id)).toEqual(["2", "1"]);
    expect(clusters[1].sourceCount).toBe(1);
  });

  it("highlights literal words unique to an alternate headline", () => {
    const parts = distinctWordParts(
      "Senate approves $42B semiconductor overhaul bill",
      "Senate advances semiconductor supply bill",
    );
    const highlighted = parts.filter((p) => p.distinct).map((p) => p.text);
    expect(highlighted).toContain("approves");
    expect(highlighted).toContain("overhaul");
    expect(highlighted).not.toContain("Senate");
    expect(highlighted).not.toContain("semiconductor");
  });
});
