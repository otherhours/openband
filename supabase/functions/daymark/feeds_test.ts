import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  cleanExcerpt,
  connectionFailureKinds,
  isPublicIP,
  normalizeURL,
  parseFeed,
  publicFetch,
  readPublisherResponse,
  sanitizeMarkup,
} from "./feeds.ts";

const time = new Date("2026-11-28T14:00:00Z");
const feed = {
  url: "https://example.org/news/feed.xml",
  name: "",
  topic: "World",
};

Deno.test("normalization preserves publisher parameters and rejects nonpublic destinations", () => {
  assert.equal(
    normalizeURL("https://Example.org/path?q=local&utm_source=rss#start"),
    "https://example.org/path?q=local",
  );
  assert.equal(
    normalizeURL("../stories/1", feed.url),
    "https://example.org/stories/1",
  );
  for (
    const url of [
      "http://2130706433",
      "http://0x7f000001/",
      "http://192.168.1.1/",
      "http://169.254.169.254/",
      "http://printer.local",
      "https://HOME.ARPA./",
      "https://news.home.arpa/",
      "http://example.org:8080/",
      "http://[::ffff:172.16.0.1]/",
      "https://admin@example.org",
      "data:text/html,x",
      "javascript:alert(1)",
      "https://exa\tmple.org/",
    ]
  ) assert.equal(normalizeURL(url), "", url);
  assert.equal(
    normalizeURL("https://notlocal.example/"),
    "https://notlocal.example/",
  );
  assert.equal(isPublicIP("8.8.8.8"), true);
  assert.equal(isPublicIP("2606:4700:4700::1111"), true);
  for (
    const ip of [
      "0.0.0.0",
      "100.64.1.2",
      "172.16.0.1",
      "192.0.2.2",
      "198.18.2.3",
      "224.0.0.1",
      "fe80::1",
      "2001:db8::1",
      "2002:7f00:1::1",
    ]
  ) assert.equal(isPublicIP(ip), false, ip);
});

Deno.test("RSS preserves full text and covers publisher wrappers and timestamps", () => {
  const records = parseFeed(
    `
    <?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
       xmlns:media="http://search.yahoo.com/mrss/">
      <channel><title>Example &amp; Local News</title>
        <item>
          <title>NASA launches a new probe - Example Local</title>
          <author>desk@example.org (Taylor News)</author>
          <link>https://news.google.com/articles/opaque</link>
          <source url="https://example.org">Example Local</source>
          <originalLink>https://example.org/articles/probe?utm_medium=rss</originalLink>
          <pubDate>Fri, 27 Nov 2026 14:00:00 GMT</pubDate>
          <description><![CDATA[<p>An attributed excerpt.</p><p>Continue reading</p>]]></description>
          <content:encoded><![CDATA[<p>Complete &amp; safe. <a href="/details">Details</a></p><script>alert(1)</script>]]></content:encoded>
          <media:group><media:thumbnail url="https://example.org/hero.jpg"/></media:group>
        </item>
        <item>
          <title>Opaque link</title>
          <link>https://news.google.com/articles/other-opaque</link>
          <content:encoded><![CDATA[<p>An intentionally clipped article…</p>]]></content:encoded>
        </item>
      </channel>
    </rss>`.trim(),
    feed.url,
    feed,
    time,
  );
  assert.equal(records.name, "Example & Local News");
  assert.deepEqual(records.unresolved, [1]);
  const [article, unresolved] = records.records;
  assert.equal(article.title, "NASA launches a new probe");
  assert.equal(article.publisher, "Example Local");
  assert.equal(article.author, "Taylor News");
  assert.equal(article.url, "https://example.org/articles/probe");
  assert.equal(article.excerpt, "An attributed excerpt.");
  assert.equal(article.image, "https://example.org/hero.jpg");
  assert.equal(article.topic, "Science");
  assert.equal(article.published, "2026-11-27T14:00:00+00:00");
  assert.equal(article.first_seen, "2026-11-28T14:00:00+00:00");
  assert.equal(article.resolved, 1);
  assert.match(
    article.body,
    /<p>Complete &amp; safe\. <a href="https:\/\/example.org\/details"/,
  );
  assert.doesNotMatch(article.body, /alert\(1\)|script/);
  assert.equal(unresolved.body, "");
  assert.equal(unresolved.resolved, 0);
  assert.equal(unresolved.excerpt, "An intentionally clipped article…");
});

Deno.test("Atom relative URLs, alternate links, categories, plain text, and XHTML parse correctly", () => {
  const parsed = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://example.org/">
    <title>Example Atom</title>
    <entry xml:base="metro/">
      <title>Ballot update</title><author><name>River Stone</name><email>river@example.org</email></author>
      <link rel="self" href="x.xml"/><link rel="alternate" href="x?q=1&amp;utm_campaign=feed"/>
      <category term="Politics"/><updated>2026-11-27T20:44:01+03:00</updated>
      <content type="xhtml"><x:div xmlns:x="http://www.w3.org/1999/xhtml"><x:p>Here is &lt;news&gt;.</x:p><x:img src="photo.jpg" alt="Town"/></x:div></content>
    </entry>
    <entry>
      <title>Plan</title><link href="plan"/><content type="text">&lt;b&gt;example&lt;/b&gt;</content>
    </entry>
  </feed>`,
    feed.url,
    feed,
    time,
  );
  const [first, second] = parsed.records;
  assert.equal(first.author, "River Stone");
  assert.equal(first.url, "https://example.org/metro/x?q=1");
  assert.equal(first.topic, "Politics");
  assert.equal(first.published, "2026-11-27T17:44:01+00:00");
  assert.match(first.body, /<div><p>Here is &lt;news&gt;\.<\/p><img/);
  assert.equal(first.image, "https://example.org/metro/photo.jpg");
  assert.equal(second.body, "<p>&lt;b&gt;example&lt;/b&gt;</p>");
});

Deno.test("markup never emits executable HTML or unsafe URL attributes", () => {
  const result = sanitizeMarkup(
    `
    <p onclick="fetch()"><a href="jav&#x61;script:alert(1)" style="color:red">Read</a>
    <svg><foreignObject><a href="https://example.org">hidden</a></foreignObject></svg>
    <math><mtext>hidden</mtext></math><img onerror="oops()" src="//127.0.0.1/img">
    <a href="//example.org/p?a=1&amp;b=2">Public</a><img src="/ok.jpg" alt="A &quot; b"><br>
    <img src="/pixel" width="1">done</p>`,
    feed.url,
  );
  assert.doesNotMatch(
    result.html,
    /javascript|onclick|onerror|style=|hidden|127\.0\.0\.1|pixel/,
  );
  assert.match(result.html, /<a>Read<\/a>/);
  assert.match(result.html, /href="https:\/\/example.org\/p\?a=1&amp;b=2"/);
  assert.match(result.html, /alt="A &quot; b"/);
  assert.equal(result.image, "https://example.org/ok.jpg");
});

Deno.test("invalid XML and entity declarations are rejected before parsing", () => {
  const xmls = [
    "<!DOCTYPE rss [<!ENTITY external SYSTEM 'file:///etc/passwd'>]><rss><channel></channel></rss>",
    "<rss><channel><item></channel></rss>",
    "<html><body>Nothing to see.</body></html>",
  ];
  for (const xml of xmls) {
    assert.throws(() => parseFeed(xml, feed.url, feed), /feed|XML/i);
  }
});

Deno.test("HTTP helper rejects private destinations and an incorrect provider allowlist before I/O", async () => {
  await assert.rejects(publicFetch("http://localhost"), /public Internet host/);
  await assert.rejects(
    publicFetch("http://169.254.169.254/"),
    /public Internet host/,
  );
  await assert.rejects(
    publicFetch("http://[::ffff:127.0.0.1]/"),
    /public Internet host/,
  );
  await assert.rejects(
    publicFetch("https://example.org/", {
      allowedHosts: new Set(["archive.org"]),
    }),
    /Invalid public URL/,
  );
});

Deno.test("connection diagnostics report error identifiers only", () => {
  const failures = new AggregateError([
    Object.assign(new Error("Private hostname"), { code: "ECONNRESET" }),
    Object.assign(new Error("Unexpected TLS identity"), {
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    }),
  ], "https://example.org/token");
  assert.deepEqual(connectionFailureKinds(failures), [
    "ECONNRESET",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ]);
  assert.deepEqual(connectionFailureKinds({ code: "private message" }), [
    "unclassified",
  ]);
});

function byteReader(value: string | Uint8Array, batch = 7) {
  const bytes = typeof value === "string"
    ? new TextEncoder().encode(value)
    : value;
  let offset = 0;
  return {
    read(buffer: Uint8Array): Promise<number | null> {
      if (offset >= bytes.length) return Promise.resolve(null);
      const view = bytes.subarray(
        offset,
        offset + Math.min(batch, buffer.length),
      );
      buffer.set(view);
      offset += view.length;
      return Promise.resolve(view.length);
    },
  };
}

Deno.test("native transport frames split headers, informational replies and chunked responses", async () => {
  const response = "HTTP/1.1 103 Early Hints\r\nLink: </style.css>\r\n\r\n" +
    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/xml\r\n\r\n" +
    "4;ext=ok\r\n<rss\r\n2\r\n/>\r\n0\r\n\r\n";
  const parsed = await readPublisherResponse(byteReader(response, 3));
  assert.equal(parsed.status, 200);
  assert.equal(parsed.headers.get("content-type"), "text/xml");
  assert.equal(new TextDecoder().decode(parsed.body), "<rss/>");
  assert.equal(
    new TextDecoder().decode(
      (await readPublisherResponse(
        byteReader(response),
        { partial: true, limit: 5 },
      )).body,
    ),
    "<rss/",
  );
  await assert.rejects(
    readPublisherResponse(byteReader(response), { limit: 5 }),
    /exceeds/,
  );
  await assert.rejects(
    readPublisherResponse(byteReader(response.replace("4;ext=ok", "z"))),
    /invalid publisher HTTP chunk/i,
  );
});

Deno.test("native transport caps decompressed bodies and rejects short content", async () => {
  const compressed = gzipSync("<rss><channel/></rss>");
  const header = new TextEncoder().encode(
    `HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${compressed.length}\r\n\r\n`,
  );
  const bytes = new Uint8Array(header.length + compressed.length);
  bytes.set(header);
  bytes.set(compressed, header.length);
  const reader = () => byteReader(bytes, 2);
  assert.equal(
    new TextDecoder().decode((await readPublisherResponse(reader())).body),
    "<rss><channel/></rss>",
  );
  await assert.rejects(
    readPublisherResponse(reader(), { limit: 6 }),
    /exceeds/,
  );
  await assert.rejects(
    readPublisherResponse(
      byteReader("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nabc"),
    ),
    /incomplete HTTP body/i,
  );
});

Deno.test("native transport recognizes shortcuts for HEAD, 304, and redirects", async () => {
  const noBody = "HTTP/1.1 304 Not Modified\r\nContent-Encoding: gzip\r\n\r\n";
  const head = "HTTP/1.1 200 OK\r\nContent-Length: 20000000\r\n\r\n";
  const redirected =
    "HTTP/1.1 302 Found\r\nContent-Length: 100\r\nLocation: https://example.org\r\n\r\n";
  assert.equal(
    (await readPublisherResponse(byteReader(noBody))).body.length,
    0,
  );
  assert.equal(
    (await readPublisherResponse(byteReader(head), { method: "HEAD" })).body
      .length,
    0,
  );
  assert.equal(
    (await readPublisherResponse(byteReader(redirected))).body.length,
    0,
  );
  await assert.rejects(
    readPublisherResponse(
      byteReader("HTTP/1.1 200 OK\r\nEtag: " + "x".repeat(32800) + "\r\n\r\n"),
    ),
    /oversized/,
  );
});

Deno.test("edition excerpts drop APOD navigation and repeated introductions", () => {
  const title = "APOD: Northern Mercury";
  const url = "https://apod.nasa.gov/apod/example.html";
  const menu = "APOD Science APOD Today’s APOD Archive";
  assert.equal(cleanExcerpt(menu, title, url), "");
  assert.equal(cleanExcerpt(menu, title, url, "Explanation: Ice reflects radar. Tomorrow's picture: Orion"), "Ice reflects radar.");
  const lead = "Astronomers found ancient ice inside Mercury craters.";
  assert.equal(cleanExcerpt(lead + " " + lead, "", url), lead);
  assert.equal(cleanExcerpt(lead, lead, url), "");
});

Deno.test("edition previews recover APOD captions and suppress unrelated live entries", () => {
  assert.equal(cleanExcerpt("Today’s APOD Archive", "APOD: Mercury", "https://science.nasa.gov/image-article/mercury",
    "<p><strong>Explanation:</strong> Mercury’s shadowy north pole appears in this selfie. A camera took the photo.</p>"),
    "Mercury’s shadowy north pole appears in this selfie.");
  const title = "Germany summons Russian ambassador over embassy damage – Europe live";
  assert.equal(cleanExcerpt("Germany confirmed embassy damage. Elsewhere, a Spanish vote is underway.", title, ""), "Germany confirmed embassy damage.");
  assert.equal(cleanExcerpt("A Spanish vote is underway.", title, ""), "");
});
