import assert from "node:assert/strict";
import {
  publishReader,
  readerPayload,
} from "../scripts/release/publish-reader.ts";

const generated = "2026-12-13T10:00:00Z";
const article = { id: "a1", title: "Harbor", paragraphs: ["Prose"] };
const news = {
  meta: { generated },
  stories: [{ id: "s1", articles: [article] }],
  reads: [article],
  sources: [{ id: "desk" }],
};
const video = {
  channel_id: "c1",
  id: "abcdefghijk",
  title: "New title",
  published: generated,
};
const watch = {
  channels: [{ id: "c1" }, { id: "c2" }],
  videos: [video],
  stale_channels: [] as string[],
};

Deno.test("publication preserves valid text and literal escapes without editing the input", () => {
  const valid = "Café 東京 😀 \\u0000 \\ud800";
  const unaffected = { ...article, title: valid, paragraphs: [valid] };
  const result = readerPayload(
    { ...news, reads: [unaffected] },
    watch,
    () => assert.fail(),
  );
  assert.deepEqual(result.news.reads, [unaffected]);
});

Deno.test("publication repairs invalid prose and reports only aggregate field counts", () => {
  const paragraphs = ["x\u0000y", "z\ud800!", "\udc00😀", "\\u0000"];
  const affected = { ...article, paragraphs };
  const messages: string[] = [];
  const result = readerPayload(
    {
      ...news,
      stories: [{ articles: [affected] }],
      reads: [{ ...article, summary: "a\0", excerpt: "\udfff" }],
    },
    { ...watch, videos: [{ ...video, title: "Old\0title" }] },
    (message) => messages.push(message),
  );
  assert.deepEqual(result.news.stories, [{
    articles: [{ ...article, paragraphs: ["x�y", "z�!", "�😀", "\\u0000"] }],
  }]);
  assert.deepEqual(result.news.reads, [{
    ...article,
    summary: "a�",
    excerpt: "�",
  }]);
  assert.deepEqual(result.watch.videos[0], {
    ...video,
    title: "Old�title",
    thumbnail: "https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg",
  });
  assert.equal(affected.paragraphs[0], "x\0y");
  assert.deepEqual(messages, [
    'Repaired reader prose fields: {"paragraphs":3,"summary":1,"excerpt":1,"title":1}',
  ]);
});

Deno.test("publication rejects invalid keys, identifiers, links, dates and unknown fields", () => {
  for (const field of ["id", "url", "published", "unknown"]) {
    assert.throws(
      () =>
        readerPayload({
          ...news,
          reads: [{ ...article, [field]: "private\udc00" }],
        }, watch),
      { message: "Invalid Unicode outside reader prose." },
    );
  }
  assert.throws(
    () => readerPayload({ ...news, stories: [{ "bad\0key": 1 }] }, watch),
    { message: "Invalid Unicode in reader key." },
  );
  assert.throws(
    () => readerPayload(news, { ...watch, stale_channels: ["c1\0"] }),
    /Invalid Unicode/,
  );
  assert.throws(
    () =>
      readerPayload({ ...news, meta: { generated: generated + "\0" } }, watch),
    /Invalid Unicode/,
  );
});

type Edition = ReturnType<typeof readerPayload>;
async function replay(
  edition: Edition,
  previous: Edition | undefined,
  current = false,
) {
  const writes: unknown[] = [];
  const tx = Object.assign(
    (parts: TemplateStringsArray, ...args: unknown[]) => {
      if (parts[0].startsWith("SELECT generated")) {
        return [{ current, videos: args[1] ? previous?.watch.videos : null }];
      }
      if (parts[0].startsWith("INSERT INTO")) writes.push(args[2]);
      return [];
    },
    { json: (value: unknown) => value },
  );
  const db = { begin: (run: (sql: typeof tx) => Promise<boolean>) => run(tx) };
  const inserted = await publishReader(
    db as unknown as Parameters<typeof publishReader>[0],
    edition,
  );
  assert.equal(inserted, !current);
  assert.equal(writes.length, current ? 0 : 1);
  return writes[0] as Edition["watch"] | undefined;
}

Deno.test("stale uploads preserve prior titles, retain seed-only uploads and allow recovery", async () => {
  const prior = readerPayload(news, {
    ...watch,
    videos: [
      { ...video, duration_seconds: 600 },
      { ...video, id: "old-upload1", channel_id: "c2" },
    ],
  });
  const incoming = readerPayload(news, {
    ...watch,
    stale_channels: ["c1"],
    videos: [
      { ...video, title: "Old seed" },
      { ...video, id: "seed-video4" },
      { ...video, id: "new-upload2", channel_id: "c2" },
    ],
  });
  const merged = await replay(incoming, prior);
  assert.deepEqual(
    merged?.videos.find((item) => item.id === video.id),
    prior.watch.videos[0],
  );
  assert.deepEqual(merged?.videos.map((item) => item.id).sort(), [
    "abcdefghijk",
    "new-upload2",
    "seed-video4",
  ]);
  assert.deepEqual(await replay(incoming, undefined), incoming.watch);
  const recovered = readerPayload(news, {
    ...watch,
    videos: [{ ...video, title: "Corrected again" }],
  });
  assert.deepEqual(await replay(recovered, prior), recovered.watch);
  assert.equal(await replay(incoming, prior, true), undefined);
});
