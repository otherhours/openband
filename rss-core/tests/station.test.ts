import { describe, expect, it } from "vitest";
import {
  buildStationShareUrl,
  decodeStation,
  encodeStation,
  MAX_STATION_ENCODED_LEN,
  MAX_STATION_FEEDS,
} from "../src/feeds/station.ts";

describe("station #v1 URL serialization", () => {
  it("round-trips a station pack cleanly and keeps 20 real feeds well under 2,000 chars", async () => {
    const feeds = [
      "https://www.construction-physics.com/feed",
      "https://newsletter.gamediscover.co/feed",
      "https://feed.tedium.co/",
      "https://www.quantamagazine.org/feed/",
      "https://feeds.arstechnica.com/arstechnica/index",
      "https://on.substack.com/feed",
      "https://stratechery.substack.com/feed",
      "https://platformer.substack.com/feed",
      "https://www.theverge.com/rss/index.xml",
      "https://www.semafor.com/rss.xml",
      "https://restofworld.org/feed/latest/",
      "https://grist.org/feed/",
      "https://feeds.npr.org/1001/rss.xml",
      "https://www.pbs.org/newshour/feeds/rss/headlines",
      "https://feeds.bbci.co.uk/news/world/rss.xml",
      "https://www.theguardian.com/world/rss",
      "https://www.wired.com/feed/rss",
      "https://www.nasa.gov/news-release/feed/",
      "https://www.eff.org/rss/updates.xml",
      "http://legacy.example.org/rss.xml",
    ];

    const share = await buildStationShareUrl("https://openband.example", "/", {
      title: "Hugo's Morning Dial — Tech & Infra",
      feeds,
    });
    expect(share.hash.startsWith("#v1.")).toBe(true);
    expect(share.feedCount).toBe(20);
    expect(share.length).toBeLessThan(1200);
    expect(share.overSafeLength).toBe(false);

    const decoded = await decodeStation(share.hash);
    expect(decoded).toEqual({
      title: "Hugo's Morning Dial — Tech & Infra",
      feeds,
    });
  });

  it("drops SSRF, credentialed, invalid, and duplicate URLs and enforces feed cap", async () => {
    const rawFeeds = [
      "https://on.substack.com/feed",
      "https://on.substack.com/feed", // dup
      "http://127.0.0.1/feed",
      "http://169.254.169.254/latest/meta-data",
      "http://localhost/rss",
      "http://[::ffff:127.0.0.1]/feed",
      "javascript:alert(1)",
      "https://user:pass@example.com/feed",
      ...Array.from({ length: 80 }, (_, i) => `https://blog${i}.example.org/feed`),
    ];

    const hash = await encodeStation({ title: "  Curated  ", feeds: rawFeeds });
    const decoded = await decodeStation(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.title).toBe("Curated");
    expect(decoded!.feeds).toHaveLength(MAX_STATION_FEEDS);
    expect(decoded!.feeds[0]).toBe("https://on.substack.com/feed");
    expect(decoded!.feeds.some((u) => /127\.0\.0\.1|169\.254|localhost|javascript|user:pass/.test(u))).toBe(false);
  });

  it("rejects malformed hashes, oversized payloads, and deflate zip bombs", async () => {
    expect(await decodeStation("")).toBeNull();
    expect(await decodeStation("#v2.abc")).toBeNull();
    expect(await decodeStation("#v1.!!!")).toBeNull();
    expect(await decodeStation("#v1." + "a".repeat(MAX_STATION_ENCODED_LEN + 1))).toBeNull();

    // Compress 64 KiB of repetitive JSON (compresses tiny, exceeds 16 KiB decompressed cap).
    const bomb = JSON.stringify(["bomb", ["https://a.example/" + "x".repeat(65000)]]);
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    await writer.write(new TextEncoder().encode(bomb));
    await writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    let bin = "";
    for (let i = 0; i < compressed.length; i++) bin += String.fromCharCode(compressed[i]);
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(b64.length).toBeLessThan(MAX_STATION_ENCODED_LEN);
    expect(await decodeStation(`#v1.${b64}`)).toBeNull();
  });
});
