import assert from "node:assert/strict";
import { createWatchSource, WatchError } from "./watch.ts";
import type { publicFetch } from "./feeds.ts";

const id = "UC9PBzalIcEQCsiIkq36PyUA";
const otherId = "UC9h8BDcXwkhZtnqoQJ7PggA";
const video = "JyVvDgiowtg";
const feed =
  `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <yt:channelId>${
    id.slice(2)
  }</yt:channelId><author><name>Audio &amp; Image</name></author>
  <entry><yt:videoId>${video}</yt:videoId><yt:channelId>${id}</yt:channelId><title>Today &amp; tomorrow</title><published>2026-12-09T10:30:00Z</published></entry>
  <entry><yt:videoId>ieVvDgiowtg</yt:videoId><yt:channelId>${otherId}</yt:channelId><title>Cross channel</title><published>2026-12-09T10:30:00Z</published></entry>
</feed>`;

function source() {
  const requests: URL[] = [];
  const fetcher: typeof publicFetch = (input, opts) => {
    const url = new URL(input);
    requests.push(url);
    assert.deepEqual([...(opts!.allowedHosts!)], ["www.youtube.com"]);
    assert.equal(url.origin, "https://www.youtube.com");
    assert(opts!.limit && opts!.timeoutMs);
    assert(opts!.allowURL!(url));
    const wrongChannel = url.searchParams.get("channel_id") === otherId;
    const html =
      `<link rel="alternate" type="application/rss+xml" href="https://www.youtube.com/feeds/videos.xml?channel_id=${id}">`;
    return Promise.resolve({
      status: wrongChannel ? 503 : 200,
      headers: new Headers(),
      url: input,
      body: new TextEncoder().encode(
        url.pathname === "/feeds/videos.xml" ? feed : html,
      ),
    });
  };
  return { ...createWatchSource(fetcher), requests };
}

Deno.test("creator handles resolve through a verified Atom feed and share uploads with the list", async () => {
  const test = source();
  assert.deepEqual(await test.resolveWatchChannel("@audio"), {
    id,
    name: "Audio & Image",
    handle: "@audio",
  });
  assert.deepEqual(await test.resolveWatchChannel(id), {
    id,
    name: "Audio & Image",
  });
  const uploads = await test.watchUploads([id, id, otherId].join(","));
  assert.deepEqual(uploads.channels, [{ id, name: "Audio & Image" }]);
  assert.deepEqual(uploads.videos, [{
    id: video,
    channel_id: id,
    published: "2026-12-09T10:30:00.000Z",
    title: "Today & tomorrow",
    thumbnail: "https://i.ytimg.com/vi/" + video + "/mqdefault.jpg",
  }]);
  assert.deepEqual(uploads.stale_channels, [otherId]);
  assert.deepEqual(test.requests.map((url) => url.pathname), [
    "/@audio",
    "/feeds/videos.xml",
    "/feeds/videos.xml",
  ]);
});

Deno.test("creator requests reject invalid references locally and empty follows make no requests", async () => {
  const test = source();
  for (
    const ref of [
      null,
      "https://example.com",
      "@simple/channel",
      "@".repeat(100),
    ]
  ) {
    await assert.rejects(
      test.resolveWatchChannel(ref),
      (e) => e instanceof WatchError && e.status === 400,
    );
  }
  for (const ids of [null, "unknown", new Array(34).fill(id).join(",")]) {
    await assert.rejects(
      test.watchUploads(ids),
      (e) => e instanceof WatchError && e.status === 400,
    );
  }
  assert.deepEqual(await test.watchUploads(""), {
    channels: [],
    videos: [],
    stale_channels: [],
  });
  assert.equal(test.requests.length, 0);
});
