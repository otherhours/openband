import { describe, expect, it } from "vitest";
import { collectTopicOptions, filterItemsByTopicAndQuery } from "../src/feeds/filter.ts";

const items = [
  {
    title: "AI chip export rules shift",
    excerpt: "New policy update in Washington.",
    publisher: "Semafor",
    author: "Reed Albergotti",
    categories: ["Politics", "Technology", "China"],
  },
  {
    title: "Grid battery factories expand",
    excerpt: "Clean power investment climbs.",
    publisher: "Semafor",
    author: "Ben Geman",
    categories: ["Energy", "Business", "technology"],
  },
  {
    title: "Elections reshape Senate outlook",
    excerpt: "Latest polling from key states.",
    publisher: "Semafor",
    author: "David Weigel",
    categories: ["Politics"],
  },
  {
    title: "Nairobi fintech raises Series B",
    excerpt: "Cross-border payments grow.",
    publisher: "Semafor",
    author: null,
    categories: ["Africa", "Business"],
  },
];

describe("client-side topic and keyword filtering", () => {
  it("deduplicates categories case-insensitively and ranks by frequency", () => {
    const topics = collectTopicOptions(items);
    expect(topics.slice(0, 3)).toEqual([
      { key: "business", label: "Business", count: 2 },
      { key: "politics", label: "Politics", count: 2 },
      { key: "technology", label: "Technology", count: 2 },
    ]);
  });

  it("caps returned topic options cleanly", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ categories: [`Topic ${i}`] }));
    expect(collectTopicOptions(many, 12)).toHaveLength(12);
  });

  it("filters by multiple selected topics using OR logic", () => {
    const filtered = filterItemsByTopicAndQuery(items, new Set(["energy", "africa"]), "");
    expect(filtered.map((i) => i.title)).toEqual([
      "Grid battery factories expand",
      "Nairobi fintech raises Series B",
    ]);
  });

  it("combines topic selection and multi-term keyword matching using AND logic", () => {
    const filtered = filterItemsByTopicAndQuery(
      items,
      new Set(["technology"]),
      "battery clean",
    );
    expect(filtered.map((i) => i.title)).toEqual(["Grid battery factories expand"]);
  });

  it("matches keywords across title, excerpt, author, and categories when no topics exist", () => {
    expect(filterItemsByTopicAndQuery(items, new Set(), "weigel").map((i) => i.title)).toEqual([
      "Elections reshape Senate outlook",
    ]);
    expect(filterItemsByTopicAndQuery(items, new Set(), "china").map((i) => i.title)).toEqual([
      "AI chip export rules shift",
    ]);
    expect(filterItemsByTopicAndQuery(items, new Set(), "")).toHaveLength(4);
  });
});
