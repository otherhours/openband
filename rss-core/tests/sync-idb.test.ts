import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import {
  exportOpml,
  listItems,
  markItemRead,
  openReaderDB,
  parseOpmlUrls,
  toggleItemSaved,
  upsertFeedResult,
} from "../src/client/db.ts";
import { refreshFeed, subscribeToUrl } from "../src/client/sync.ts";

const RSS_ONE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Substack Demo</title>
<item><guid>id-1</guid><title>First Essay</title><link>https://demo.substack.com/p/first</link><pubDate>Fri, 27 Nov 2026 14:00:00 GMT</pubDate><description>Hello.</description></item>
</channel></rss>`;

const RSS_TWO = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Substack Demo</title>
<item><guid>id-1</guid><title>First Essay (edited)</title><link>https://demo.substack.com/p/first</link><pubDate>Fri, 27 Nov 2026 14:00:00 GMT</pubDate><description>Hello updated.</description></item>
<item><guid>id-2</guid><title>Second Essay</title><link>https://demo.substack.com/p/second</link><pubDate>Sat, 28 Nov 2026 14:00:00 GMT</pubDate><description>World.</description></item>
</channel></rss>`;

describe("IndexedDB & sync engine", () => {
  it("deduplicates items across refreshes while preserving readAt, savedAt, and firstSeenAt", async () => {
    const db = await openReaderDB(`test_db_${Math.random()}`);
    await upsertFeedResult(
      db,
      "https://demo.substack.com/feed",
      { title: "Demo", lastFetchedAt: 1000, lastSuccessAt: 1000 },
      [
        {
          externalId: "id-1",
          url: "https://demo.substack.com/p/first",
          title: "First",
          author: null,
          publisher: "Demo",
          domain: "demo.substack.com",
          excerpt: "one",
          bodyHtml: "<p>one</p>",
          image: "",
          categories: [],
          publishedAt: "2026-11-27T14:00:00+00:00",
          isTruncated: false,
        },
      ],
      1000,
    );

    const [initial] = await listItems(db);
    await markItemRead(db, initial.id, true, 2000);
    await toggleItemSaved(db, initial.id, 3000);

    await upsertFeedResult(
      db,
      "https://demo.substack.com/feed",
      { title: "Demo", lastFetchedAt: 5000, lastSuccessAt: 5000 },
      [
        {
          ...initial,
          title: "First (updated)",
          excerpt: "two",
        },
      ],
      5000,
    );

    const items = await listItems(db);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("First (updated)");
    expect(items[0].firstSeenAt).toBe(1000);
    expect(items[0].readAt).toBe(2000);
    expect(items[0].savedAt).toBe(3000);
  });

  it("subscribes via autodiscovery, sends cache: 'no-store' + ETag, and handles 304", async () => {
    const db = await openReaderDB(`test_sync_${Math.random()}`);
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      expect(init?.cache).toBe("no-store");
      if (url === "/api/feed?url=https%3A%2F%2Fdemo.substack.com%2F") {
        return new Response(
          JSON.stringify({ error: { code: "html_not_feed", message: "HTML" } }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "/api/discover?url=https%3A%2F%2Fdemo.substack.com%2F") {
        return new Response(
          JSON.stringify({
            candidates: [
              { url: "https://demo.substack.com/feed", title: "Substack Demo", format: "xml" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.startsWith("/api/feed?url=https%3A%2F%2Fdemo.substack.com%2Ffeed")) {
        const headers = new Headers(init?.headers);
        if (headers.get("If-None-Match") === 'W/"v1"') {
          return new Response(null, { status: 304, headers: { ETag: 'W/"v1"' } });
        }
        if (headers.get("If-None-Match") === 'W/"v0"') {
          return new Response(RSS_TWO, {
            status: 200,
            headers: { ETag: 'W/"v2"', "X-Cache": "MISS" },
          });
        }
        return new Response(RSS_ONE, {
          status: 200,
          headers: { ETag: 'W/"v1"', "X-Cache": "MISS" },
        });
      }
      return new Response("unexpected", { status: 500 });
    });

    const sub = await subscribeToUrl(db, "demo.substack.com", {
      fetchImpl: fetchMock,
      nowMs: () => 10_000,
    });
    expect(sub.feed.id).toBe("https://demo.substack.com/feed");
    expect(sub.itemCount).toBe(1);

    // Within cooldown -> skipped without force.
    const skipped = await refreshFeed(db, sub.feed.id, { force: false }, {
      fetchImpl: fetchMock,
      nowMs: () => 20_000,
    });
    expect(skipped.status).toBe("skipped");

    // Past cooldown with matching ETag -> 304 not_modified.
    const notMod = await refreshFeed(db, sub.feed.id, { force: false }, {
      fetchImpl: fetchMock,
      nowMs: () => 200_000,
    });
    expect(notMod.status).toBe("not_modified");

    // OPML round-trip.
    const opml = await exportOpml(db);
    expect(parseOpmlUrls(opml)).toEqual(["https://demo.substack.com/feed"]);
  });
});
