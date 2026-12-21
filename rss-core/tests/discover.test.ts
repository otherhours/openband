import { describe, expect, it } from "vitest";
import { discoverFeedLinks, fallbackFeedPaths } from "../src/feeds/discover.ts";

describe("feed autodiscovery", () => {
  it("extracts Substack /feed links and ranks main feed above comments feed", () => {
    const html = `<!doctype html><html><head>
      <link rel="alternate" type="application/rss+xml" title="Comments Feed" href="/comments/feed/" />
      <link rel="alternate" type="application/rss+xml" title="On Substack" href="/feed" />
      <link rel="alternate" type="application/json" href="https://example.substack.com/wp-json/wp/v2/pages/1" />
      <link rel="alternate" type="application/json+oembed" href="https://example.substack.com/oembed" />
    </head><body></body></html>`;

    const candidates = discoverFeedLinks(html, "https://example.substack.com/");
    expect(candidates).toEqual([
      { url: "https://example.substack.com/feed", title: "On Substack", format: "xml" },
      { url: "https://example.substack.com/comments/feed/", title: "Comments Feed", format: "xml" },
    ]);
  });

  it("honors <base href> and ignores WordPress wp-json noise", () => {
    const html = `<head>
      <base href="https://blog.example.org/writing/">
      <link rel="alternate" type="application/json" href="/wp-json/wp/v2/posts/42">
      <link rel="alternate" type="application/feed+json" title="JSON Feed" href="feed.json">
    </head>`;

    const candidates = discoverFeedLinks(html, "https://blog.example.org/");
    expect(candidates).toEqual([
      { url: "https://blog.example.org/writing/feed.json", title: "JSON Feed", format: "json" },
    ]);
  });

  it("produces at most 3 well-known fallback paths prioritizing /feed", () => {
    expect(fallbackFeedPaths("https://custom.example/")).toEqual([
      "https://custom.example/feed",
      "https://custom.example/feed.xml",
      "https://custom.example/rss.xml",
    ]);
    expect(fallbackFeedPaths("https://custom.example/newsletter/")).toEqual([
      "https://custom.example/newsletter/feed",
      "https://custom.example/feed",
      "https://custom.example/feed.xml",
    ]);
  });
});
