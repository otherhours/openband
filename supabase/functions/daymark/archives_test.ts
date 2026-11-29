import assert from "node:assert/strict";
import { lookup } from "./archives.ts";

const PUBLISHER = "https://example.org/story?id=3";

function mockFetch(replies: Array<Response | Error | (() => Response)>) {
  const urls: string[] = [];
  const fetcher: typeof fetch = (input, init) => {
    urls.push(String(input));
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.method ?? "GET", "GET");
    const reply = replies.shift();
    assert.ok(reply, "lookups must not make unexpected requests");
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(typeof reply === "function" ? reply() : reply);
  };
  return { urls, fetcher };
}

function wayback(url: string) {
  return Response.json({
    archived_snapshots: { closest: { available: true, status: "200", url } },
  });
}

Deno.test("confirms an Archive.today short capture before looking elsewhere", async () => {
  const { urls, fetcher } = mockFetch([
    Response.redirect("https://archive.ph/3cAbX"),
    new Response("<title>Article</title>"),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), {
    status: "found",
    url: "https://archive.ph/3cAbX",
    provider: "Archive.today",
  });
  assert.deepEqual(urls, [
    "https://archive.today/newest/https://example.org/story%3Fid%3D3",
    "https://archive.ph/3cAbX",
  ]);
});

Deno.test("falls back to an exact Wayback match and upgrades the archive URL", async () => {
  const capture =
    "http://web.archive.org/web/20241128204808/https://www.example.org/story?id=3";
  const { urls, fetcher } = mockFetch([
    new Response("", { status: 404 }),
    wayback(capture),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), {
    status: "found",
    url: capture.replace("http:", "https:"),
    provider: "Wayback Machine",
  });
  assert.equal(new URL(urls[1]).searchParams.get("url"), PUBLISHER);
});

Deno.test("requires two explicit misses to report no public snapshot", async () => {
  const { fetcher } = mockFetch([
    new Response("No results found", { status: 200 }),
    Response.json({ archived_snapshots: {} }),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), { status: "miss" });
});

Deno.test("reports timeout when one provider times out and the other misses", async () => {
  const { fetcher } = mockFetch([
    new DOMException("deadline", "TimeoutError"),
    Response.json({ archived_snapshots: {} }),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), { status: "timeout" });
});

Deno.test("rejects third-party redirects and Wayback snapshots for related but different URLs", async () => {
  const { urls, fetcher } = mockFetch([
    Response.redirect("https://meta.invalid/admin"),
    wayback(
      "https://web.archive.org/web/20241128204808/https://example.org/story?id=4",
    ),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), { status: "unavailable" });
  assert.deepEqual(urls.map((url) => new URL(url).hostname), [
    "archive.today",
    "archive.org",
  ]);
});

Deno.test("preserves reserved path escapes when matching a publisher URL", async () => {
  const { fetcher } = mockFetch([
    new Response("", { status: 404 }),
    wayback(
      "https://web.archive.org/web/20241128204808/https://example.org/a/b",
    ),
  ]);
  assert.deepEqual(await lookup("https://example.org/a%2Fb", fetcher), {
    status: "unavailable",
  });
});

Deno.test("an anti-bot reply does not confirm a snapshot or a miss", async () => {
  const { fetcher } = mockFetch([
    Response.redirect("https://archive.ph/3cAbX"),
    new Response("<title>Just a moment</title>", { status: 200 }),
    Response.json({ archived_snapshots: {} }),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), { status: "unavailable" });
});

Deno.test("accepts an exact long Archive.today permalink", async () => {
  const capture =
    "https://archive.ph/2024.11.28/https://example.org/story?id=3";
  const { fetcher } = mockFetch([
    Response.redirect(capture),
    new Response("<title>Article</title>"),
  ]);
  assert.deepEqual(await lookup(PUBLISHER, fetcher), {
    status: "found",
    url: capture,
    provider: "Archive.today",
  });
});

Deno.test("stops reading Archive.today HTML after the required prefix", async () => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(160_100));
    },
    cancel() {
      canceled = true;
    },
  });
  const { fetcher } = mockFetch([
    Response.redirect("https://archive.ph/3cAbX"),
    new Response(body),
  ]);
  assert.equal((await lookup(PUBLISHER, fetcher)).status, "found");
  assert.equal(canceled, true);
});
