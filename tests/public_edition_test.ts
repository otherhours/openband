import assert from "node:assert/strict";
import { validatePublic } from "../supabase/functions/daymark/public-edition.js";
import { readerPayload } from "../scripts/release/publish-reader.ts";
import { edition, watch, following } from "./public_fixture.js";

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
  const withFollowing = readerPayload(edition, watch, following);
  validatePublic("following", withFollowing.following);
  assert.throws(() => readerPayload(edition, watch, { ...following, format: "bad" }), /Invalid public/);
  assert.throws(() => readerPayload(edition, watch, { ...following, extra: true }), /Invalid public/);
  assert.throws(() => readerPayload(edition, watch, { ...following, items: [{ ...article, summary: "copied" }] }), /Invalid public/);
  assert.throws(() => readerPayload(edition, watch, { ...following, items: [{ ...article, url: "https://archive.is/123" }] }), /Invalid public/);
});
