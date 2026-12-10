import assert from "node:assert/strict";
import { type publicFetch } from "./feeds.ts";
import { feedPreview, readPublicArticle } from "./reader.ts";

const PUBLISHER = "https://gazette.example/story/docks";
const ARCHIVE = "https://web.archive.org/web/20260101121212/" + PUBLISHER;
const PAGE = `
  <article>
    <header><h1>Fictional headline</h1><p>Publisher byline</p></header>
    <div itemprop="articleBody">
      <p>The Lantern Gazette visited the fictional harbor on Tuesday morning.
      Workers carried wooden signs along the east pier and counted six painted
      posts before beginning the community meeting.</p>
      <p>The project will repaint the boardwalk in alternating shades of blue
      and gold. Volunteers described the schedule in
      <a href="./notice" onclick="alert(1)">the council notice</a> and asked
      local artists to submit designs before the next meeting.</p>
      <p class="sr-only">Hidden accessibility fixture.</p>
      <div style="display: none"><p>Hidden inline fixture.</p></div>
      <p aria-hidden="true">Hidden attribute fixture.</p>
      <aside><p>Related story fixture.</p></aside>
      <div class="related-articles"><p>Related card fixture.</p></div>
      <script type="application/ld+json">{"articleBody":"Hidden structured fixture."}</script>
      <p><a href="javascript:alert(1)">Unsafe link fixture</a>
        <img src="/photos/harbor.png" onerror="alert(1)" alt="Fictional harbor">
      </p>
    </div>
  </article>`;

function fixture(
  page = PAGE,
  options: { url?: string; status?: number; contentType?: string } = {},
) {
  const seen: Array<Parameters<typeof publicFetch>> = [];
  const fetcher: typeof publicFetch = (url, request) => {
    seen.push([url, request]);
    return Promise.resolve({
      status: options.status ?? 200,
      headers: new Headers({
        "content-type": options.contentType ?? "text/html; charset=UTF-8",
      }),
      body: new TextEncoder().encode(page),
      url: options.url ?? url,
    });
  };
  return { fetcher, seen };
}

Deno.test("reads and sanitizes the visible article, leaving behind publisher chrome", async () => {
  const { fetcher, seen } = fixture();
  const html = await readPublicArticle(
    PUBLISHER,
    "publisher",
    undefined,
    fetcher,
  );
  assert.ok(html);
  assert.match(html, /Lantern Gazette visited the fictional harbor/);
  assert.match(html, /href="https:\/\/gazette\.example\/story\/notice"/);
  assert.match(html, /src="https:\/\/gazette\.example\/photos\/harbor\.png"/);
  assert.doesNotMatch(
    html,
    /byline|fixture\.<|structured|related card|javascript:|onerror|onclick/i,
  );
  assert.ok(seen[0][1]?.timeoutMs && seen[0][1]?.limit);
});

Deno.test("rejects visible access prompts and hidden paywall policy metadata", async () => {
  for (
    const marker of [
      "<aside class='paywall-overlay'>Subscribe to continue reading</aside>",
      "<div>Sign in to read this article</div>",
      '<script type="application/ld+json">{"isAccessibleForFree":false}</script>',
      '<meta itemprop="isAccessibleForFree" content="false">',
      "<title>Just a moment...</title>",
    ]
  ) {
    const { fetcher } = fixture(marker + PAGE);
    assert.equal(
      await readPublicArticle(PUBLISHER, "publisher", undefined, fetcher),
      null,
      marker,
    );
  }
});

Deno.test("recognizes complete access notices within the same line and distance", async () => {
  for (
    const [prompt, blocked] of [
      ["SUBSCRIBE" + ".".repeat(70) + "keep reading", true],
      ["Subscribe" + ".".repeat(71) + "keep reading", false],
      ["Subscribe\nkeep reading", false],
      ["Unsubscribe to continue reading", false],
      ["Sign in if you want to register to read the rest", true],
      ["You have reached your free reading limit.", true],
    ] as const
  ) {
    // A notice outside the article is checked before article text is flattened.
    const { fetcher } = fixture(`<aside>${prompt}</aside>` + PAGE);
    assert.equal(
      await readPublicArticle(PUBLISHER, "publisher", undefined, fetcher) ===
        null,
      blocked,
      prompt,
    );
  }
  const { fetcher } = fixture(
    PAGE.replace(
      "Workers carried",
      "<span>Sign in</span> to continue reading. Workers carried",
    ),
  );
  assert.equal(
    await readPublicArticle(PUBLISHER, "publisher", undefined, fetcher),
    null,
  );
});

Deno.test("requires substantive visible article paragraphs", async () => {
  for (
    const markup of [
      "<main><p>Only a short excerpt.</p></main>",
      `<div hidden>${PAGE}</div>`,
      '<main><script type=\'application/ld+json\'>{"articleBody":"Lots of only structured prose"}</script></main>',
    ]
  ) {
    const { fetcher } = fixture(markup);
    assert.equal(
      await readPublicArticle(PUBLISHER, "publisher", undefined, fetcher),
      null,
    );
  }
});

Deno.test("external HTML failures fall back to an excerpt", async () => {
  for (
    const options of [{ status: 403 }, { contentType: "application/json" }]
  ) {
    const { fetcher } = fixture(PAGE, options);
    assert.equal(
      await readPublicArticle(PUBLISHER, "publisher", undefined, fetcher),
      null,
    );
  }
  const offline: typeof publicFetch = () =>
    Promise.reject(new Error("fixture"));
  assert.equal(
    await readPublicArticle(PUBLISHER, "publisher", undefined, offline),
    null,
  );
});

Deno.test("rejects archive provider URLs in publisher mode and unsafe archive replay redirects", async () => {
  const { fetcher, seen } = fixture();
  const submit = "https://web.archive.org/save/" + PUBLISHER;
  assert.equal(
    await readPublicArticle(submit, "publisher", undefined, fetcher),
    null,
  );
  assert.equal(
    await readPublicArticle(submit, "archive", PUBLISHER, fetcher),
    null,
  );
  assert.equal(seen.length, 0);
  assert.ok(await readPublicArticle(ARCHIVE, "archive", PUBLISHER, fetcher));
  const { allowedHosts, allowURL } = seen[0][1]!;
  assert.deepEqual([...allowedHosts!], ["web.archive.org"]);
  assert.equal(allowURL!(new URL(submit)), false);
  assert.equal(allowURL!(new URL("https://evil.example/" + ARCHIVE)), false);
  assert.equal(
    allowURL!(new URL(ARCHIVE.replace("https://web.", "http://web."))),
    false,
  );
  assert.equal(
    allowURL!(new URL(ARCHIVE.replace("/docks", "/different"))),
    false,
  );
});

Deno.test("uses a matching publisher base for archived relative links", async () => {
  const { fetcher, seen } = fixture();
  const html = await readPublicArticle(ARCHIVE, "archive", PUBLISHER, fetcher);
  assert.match(html ?? "", /href="https:\/\/gazette\.example\/story\/notice"/);
  assert.equal(
    await readPublicArticle(
      ARCHIVE,
      "archive",
      PUBLISHER + "/different",
      fetcher,
    ),
    null,
  );
  assert.equal(seen.length, 1);
});

Deno.test("reads visible replay text even when original-site metadata marks a subscription", async () => {
  const { fetcher } = fixture(
    `
    <meta itemprop="isAccessibleForFree" content="false">
    <script type="application/ld+json">{
      "isAccessibleForFree":false,
      "articleBody":"Hidden-only story must never appear."
    }</script>` + PAGE,
  );
  const html = await readPublicArticle(ARCHIVE, "archive", PUBLISHER, fetcher);
  assert.match(html ?? "", /Lantern Gazette visited the fictional harbor/);
  assert.doesNotMatch(html ?? "", /Hidden-only story/);
  const blocked = fixture(
    "<div class='paywall-overlay'>Subscribe to continue reading</div>" + PAGE,
  );
  assert.equal(
    await readPublicArticle(ARCHIVE, "archive", PUBLISHER, blocked.fetcher),
    null,
  );
});

Deno.test("only assigns the publisher base to a short capture when the original is verified", async () => {
  const url = "https://archive.ph/abcde";
  let { fetcher } = fixture(PAGE);
  const ownBase = await readPublicArticle(url, "archive", PUBLISHER, fetcher);
  assert.match(ownBase ?? "", /href="https:\/\/archive\.ph\/notice"/);

  ({ fetcher } = fixture(`<link rel="canonical" href="${PUBLISHER}">` + PAGE));
  const publisherBase = await readPublicArticle(
    url,
    "archive",
    PUBLISHER,
    fetcher,
  );
  assert.match(
    publisherBase ?? "",
    /href="https:\/\/gazette\.example\/story\/notice"/,
  );
});

Deno.test("a continuation to the same article distinguishes teasers from full reviews", () => {
  assert.ok(
    feedPreview(
      '<p>Opening.</p><a href="/story/docks?utm_medium=rss">Read full article</a><a href="#comments">Comments</a>',
      PUBLISHER,
    ),
  );
  assert.equal(
    feedPreview('<a href="/a-different-story">Read more</a>', PUBLISHER),
    false,
  );
  assert.equal(
    feedPreview("<p>We read the full article.</p>", PUBLISHER),
    false,
  );
});
