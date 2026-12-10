import assert from "node:assert/strict";
import { indexArticles } from "./index_text.ts";
import { readArticleParagraphs } from "../supabase/functions/daymark/reader.ts";
import type { ArchiveResult } from "../supabase/functions/daymark/archives.ts";

const url =
  "https://www.upi.com/Top_News/US/2026/12/09/supreme-court-third-country-deportations/1831796831153/";
const title = "Supreme Court to hear arguments on third-country deportations";
const target = { title, url, excerpt: "A short feed preview.", feedLength: 0 };
const line =
  "The fictional newspaper published its next report after the afternoon meeting. ";
const body = Array.from(
  { length: 15 },
  (_, i) => "Paragraph " + (i + 1) + ". " + line.repeat(12).trim(),
);
const content = body.map((p, i) =>
  "<p>" + p + "</p>" + (i === 4 ? "<aside>Ignore this widget</aside>" : "")
).join("");
const html = "<title>" + title +
  ' - UPI.com</title><article itemprop="articleBody">' + content +
  '<div class="stph_caption">Gallery caption</div><div class="read-more-inline"><h3>Read More</h3></div></article>';
const respond = (page: string) => (url: string) =>
  Promise.resolve({
    url,
    status: 200,
    headers: new Headers({ "content-type": "text/html" }),
    body: new TextEncoder().encode(page),
  });

Deno.test("indexes a UPI-shaped publisher page through its final paragraph without archive requests", async () => {
  const result = await indexArticles([target], {
    resolve: async (input) => input,
    read: (url, source, original, title) =>
      readArticleParagraphs(url, source, original!, title, respond(html)),
    async *archives(): AsyncGenerator<ArchiveResult> {
      throw Error("Unexpected archive request");
    },
  });
  assert.deepEqual(result[url], {
    paragraphs: body,
    text_source: "publisher",
    text_url: url,
  });
});

Deno.test("falls through a publisher teaser and an unrelated Archive.today capture to the matching Wayback report", async () => {
  const today = "https://archive.is/abcde";
  const wayback = "https://web.archive.org/web/20261209180000/" + url;
  const requested: string[] = [];
  const result = await indexArticles([target], {
    resolve: async (input) => input,
    async read(address, source, original, title) {
      requested.push(address);
      const page = address === url
        ? html.replace("</article>", "<p>Continue reading</p></article>")
        : address === today
        ? html.replace(
          "</title>",
          '</title><link rel="canonical" href="https://other.example/unrelated">',
        )
        : html;
      return await readArticleParagraphs(
        address,
        source,
        original!,
        title,
        respond(page),
      );
    },
    async *archives() {
      yield { status: "found", provider: "Archive.today", url: today };
      yield { status: "found", provider: "Wayback Machine", url: wayback };
    },
  });
  assert.deepEqual(requested, [url, today, wayback]);
  assert.deepEqual(result[url], {
    paragraphs: body,
    text_source: "Wayback Machine",
    text_url: wayback,
  });
});

Deno.test("recognizes flattened snapshot paragraphs and rejects a different headline or an excerpt echo", async () => {
  const replay = "https://web.archive.org/web/20261209180000/" + url;
  const page = "<title>" + title + "</title><div>" +
    body.map((p) => "<div>" + p + "</div>").join("") + "</div>";
  assert.deepEqual(
    await readArticleParagraphs(replay, "archive", url, title, respond(page)),
    body,
  );
  assert.equal(
    await readArticleParagraphs(
      url,
      "publisher",
      url,
      "Entirely unrelated headline",
      respond(html),
    ),
    null,
  );
  const result = await indexArticles([target], {
    resolve: async (input) => input,
    read: async () => [target.excerpt],
    async *archives() {
      yield { status: "miss" };
    },
  });
  assert.equal(result[url], null);
});
