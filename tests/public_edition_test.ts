import assert from "node:assert/strict";
import { validatePublic } from "../supabase/functions/daymark/public-edition.js";
import { readerPayload, verifyTagSupport } from "../scripts/release/publish-reader.ts";
import { edition, watch } from "./public_fixture.js";

Deno.test("private fields, archive links and invalid nested metadata cannot be published", () => {
  const sanitized = readerPayload(edition, watch);
  validatePublic("news", sanitized.news);
  validatePublic("watch", sanitized.watch);
  const first = edition.stories[0];
  const issue = edition.newsletters[0];
  const article = first.articles[0];
  for (const input of [
    { ...edition, format: "legacy" },
    { ...edition, stories: [{ ...first, consensus: { text: "copied" } }] },
    { ...edition, stories: [{ ...first, articles: [{ ...article, paragraphs: ["private"] }, article] }] },
    { ...edition, stories: [{ ...first, owners: [["private", { secret: true }]] }] },
    { ...edition, reads: [{ ...article, text_url: "https://archive.is/123" }] },
    { ...edition, reads: [{ ...article, url: "https://web.archive.org/web/123/" }] },
    { ...edition, reads: [{ ...article, url: "javascript:void(0)" }] },
    { ...edition, sources: [{ ...edition.sources[0], error: "internal details" }] },
    { ...edition, newsletters: [{ ...issue, issues: [{ ...issue.issues[0], paragraphs: ["copy"] }] }] },
    { ...edition, meta: { ...edition.meta, saved: ["private"] } },
  ]) assert.throws(() => readerPayload(input, watch), /Invalid public/);
  assert.throws(() => readerPayload(edition, { ...watch, preferences: [] }), /Invalid public/);
});

Deno.test("only bounded catalog labels may accompany links and videos", () => {
  for (const tags of [["private text"], ["toString"], ["__proto__"], [1], Array(13).fill("Space"), "Space"]) {
    const reads = [{ ...edition.reads[0], tags }];
    const videos = [{ ...watch.videos[0], tags }];
    assert.throws(() => readerPayload({ ...edition, reads }, watch), /Invalid public/);
    assert.throws(() => readerPayload(edition, { ...watch, videos }), /Invalid public/);
  }
  const tagged = { ...edition, reads: [{ ...edition.reads[0], tags: ["Prime Energy"] }] };
  assert.deepEqual(readerPayload(tagged, watch).news, tagged);
});

Deno.test("a scheduled publication requires the deployed handler to accept catalog labels", async () => {
  for (const res of [new Response(), new Response(null, {status:503, headers:{"X-Openband-Tags":"1"}})]) {
    await assert.rejects(verifyTagSupport(() => Promise.resolve(res)), /compatible public reader/);
  }
  await verifyTagSupport((_url, init) => {
    assert.equal(new Headers(init?.headers).get("x-openband-tags"), "1");
    return Promise.resolve(new Response(null, {headers:{"X-Openband-Tags":"1"}}));
  });
});
