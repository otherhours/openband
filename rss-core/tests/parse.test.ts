import { describe, expect, it } from "vitest";
import { FeedParseError, parseFeedDocument } from "../src/feeds/parse.ts";
import { cleanExcerpt, sanitizeMarkup } from "../src/feeds/sanitize.ts";
import { decodeFeed, sniffFeedText } from "../src/feeds/sniff.ts";

const now = new Date("2026-11-28T14:00:00Z");
const feedUrl = "https://example.org/news/feed.xml";

describe("feed parsing & sanitization", () => {
  it("parses RSS 2.0, preserves Substack teaser bodyHtml, and strips scripts", () => {
    const xml = `
      <?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
           xmlns:media="http://search.yahoo.com/mrss/">
        <channel><title>Example &amp; Local News</title>
          <link>https://example.org/</link>
          <item>
            <title>NASA launches a new probe - Example Local</title>
            <guid isPermaLink="false">post-1</guid>
            <author>desk@example.org (Taylor News)</author>
            <link>https://news.google.com/articles/opaque</link>
            <source url="https://example.org">Example Local</source>
            <originalLink>https://example.org/articles/probe?utm_medium=rss</originalLink>
            <category>Space</category>
            <pubDate>Fri, 27 Nov 2026 14:00:00 GMT</pubDate>
            <description><![CDATA[<p>An attributed excerpt.</p><p>Continue reading</p>]]></description>
            <content:encoded><![CDATA[<p>Complete &amp; safe. <a href="/details">Details</a></p><script>alert(1)</script>]]></content:encoded>
            <media:group><media:thumbnail url="https://example.org/hero.jpg"/></media:group>
          </item>
          <item>
            <title>Paid essay preview</title>
            <guid>https://example.substack.com/p/paid-essay</guid>
            <link>https://example.substack.com/p/paid-essay</link>
            <content:encoded><![CDATA[<p>Opening paragraph of a paid essay.</p><p>Subscribe to continue reading…</p>]]></content:encoded>
          </item>
        </channel>
      </rss>`.trim();

    const parsed = parseFeedDocument(xml, feedUrl, now);
    expect(parsed.format).toBe("xml");
    expect(parsed.title).toBe("Example & Local News");
    expect(parsed.siteUrl).toBe("https://example.org/");
    expect(parsed.items).toHaveLength(2);

    const [first, teaser] = parsed.items;
    expect(first.externalId).toBe("post-1");
    expect(first.title).toBe("NASA launches a new probe");
    expect(first.publisher).toBe("Example Local");
    expect(first.author).toBe("Taylor News");
    expect(first.url).toBe("https://example.org/articles/probe");
    expect(first.excerpt).toBe("An attributed excerpt.");
    expect(first.image).toBe("https://example.org/hero.jpg");
    expect(first.categories).toEqual(["Space"]);
    expect(first.publishedAt).toBe("2026-11-27T14:00:00+00:00");
    expect(first.isTruncated).toBe(false);
    expect(first.bodyHtml).toMatch(/<p>Complete &amp; safe\. <a href="https:\/\/example\.org\/details"/);
    expect(first.bodyHtml).not.toMatch(/alert\(1\)|script/);

    // Substack teaser HTML must be preserved with isTruncated=true.
    expect(teaser.isTruncated).toBe(true);
    expect(teaser.bodyHtml).toContain("Opening paragraph of a paid essay.");
    expect(teaser.bodyHtml).toContain("Subscribe to continue reading");
  });

  it("parses Atom 1.0 with xml:base, XHTML content, and plain text content", () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://example.org/">
      <title>Example Atom</title>
      <entry xml:base="metro/">
        <id>urn:entry:1</id>
        <title>Ballot update</title>
        <author><name>River Stone</name><email>river@example.org</email></author>
        <link rel="self" href="x.xml"/>
        <link rel="alternate" href="x?q=1&amp;utm_campaign=feed"/>
        <category term="Politics"/>
        <updated>2026-11-27T20:44:01+03:00</updated>
        <content type="xhtml"><x:div xmlns:x="http://www.w3.org/1999/xhtml"><x:p>Here is &lt;news&gt;.</x:p><x:img src="photo.jpg" alt="Town"/></x:div></content>
      </entry>
      <entry>
        <title>Plan</title>
        <link href="plan"/>
        <content type="text">&lt;b&gt;example&lt;/b&gt;</content>
      </entry>
    </feed>`;

    const parsed = parseFeedDocument(atom, feedUrl, now);
    const [first, second] = parsed.items;
    expect(first.externalId).toBe("urn:entry:1");
    expect(first.author).toBe("River Stone");
    expect(first.url).toBe("https://example.org/metro/x?q=1");
    expect(first.categories).toEqual(["Politics"]);
    expect(first.publishedAt).toBe("2026-11-27T17:44:01+00:00");
    expect(first.bodyHtml).toMatch(/<div><p>Here is &lt;news&gt;\.<\/p><img/);
    expect(first.image).toBe("https://example.org/metro/photo.jpg");
    expect(second.bodyHtml).toBe("<p>&lt;b&gt;example&lt;/b&gt;</p>");
  });

  it("parses RDF 1.0 feeds", () => {
    const rdf = `<?xml version="1.0" encoding="UTF-8"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
        <channel><title>RDF Feed</title><link>https://example.org/</link></channel>
        <item rdf:about="https://example.org/1">
          <title>RDF Story</title>
          <link>https://example.org/1</link>
          <description>Hello from RDF 1.0.</description>
        </item>
      </rdf:RDF>`;

    const parsed = parseFeedDocument(rdf, "https://example.org/index.rdf", now);
    expect(parsed.title).toBe("RDF Feed");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].title).toBe("RDF Story");
  });

  it("parses JSON Feed 1.1 and sanitizes HTML", () => {
    const jsonFeed = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Indie Blog",
      home_page_url: "https://indie.example/",
      items: [
        {
          id: "jf-1",
          url: "https://indie.example/post-1?utm_source=jf",
          title: "JSON Feed Post",
          authors: [{ name: "Alex" }],
          tags: ["essays", "rss"],
          date_published: "2026-12-01T12:00:00Z",
          content_html: '<p>Hi <script>evil()</script><a href="https://indie.example/a">link</a></p>',
          image: "https://indie.example/cover.png",
        },
      ],
    });

    const parsed = parseFeedDocument(jsonFeed, "https://indie.example/feed.json", now);
    expect(parsed.format).toBe("json");
    expect(parsed.title).toBe("Indie Blog");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].externalId).toBe("jf-1");
    expect(parsed.items[0].url).toBe("https://indie.example/post-1");
    expect(parsed.items[0].author).toBe("Alex");
    expect(parsed.items[0].categories).toEqual(["essays", "rss"]);
    expect(parsed.items[0].bodyHtml).not.toMatch(/script|evil/);
    expect(parsed.items[0].image).toBe("https://indie.example/cover.png");
  });

  it("strips unsafe markup, event handlers, javascript URLs, and 1x1 pixels", () => {
    const result = sanitizeMarkup(
      `<p onclick="fetch()"><a href="jav&#x61;script:alert(1)" style="color:red">Read</a>
      <svg><foreignObject><a href="https://example.org">hidden</a></foreignObject></svg>
      <math><mtext>hidden</mtext></math><img onerror="oops()" src="//127.0.0.1/img">
      <a href="//example.org/p?a=1&amp;b=2">Public</a><img src="/ok.jpg" alt="A &quot; b"><br>
      <img src="/pixel-w" width="1"><img src="/pixel-h" height="1">done</p>`,
      feedUrl,
    );
    expect(result.html).not.toMatch(/javascript|onclick|onerror|style=|hidden|127\.0\.0\.1|pixel/);
    expect(result.html).toContain("<a>Read</a>");
    expect(result.html).toContain('href="https://example.org/p?a=1&amp;b=2"');
    expect(result.html).toContain('alt="A &quot; b"');
    expect(result.image).toBe("https://example.org/ok.jpg");
  });

  it("rejects XXE DOCTYPE/ENTITY, malformed XML, non-feed JSON, and HTML", () => {
    expect(() =>
      parseFeedDocument(
        '<!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel></channel></rss>',
        feedUrl,
      )
    ).toThrow(FeedParseError);
    expect(() => parseFeedDocument("<rss><channel><item></channel></rss>", feedUrl)).toThrow(
      FeedParseError,
    );
    expect(() => parseFeedDocument('{"ok":true,"data":[1,2,3]}', feedUrl)).toThrow(FeedParseError);
    expect(() => parseFeedDocument("<html><body>Hi</body></html>", feedUrl)).toThrow(
      FeedParseError,
    );
  });

  it("decodes malformed charset labels safely and sniffs feed kinds", () => {
    const bytes = new TextEncoder().encode('<?xml version="1.0" encoding="bogus-999"?><rss/>');
    expect(decodeFeed(bytes, "application/xml; charset=nope")).toContain("<rss/>");
    expect(sniffFeedText('<!doctype html><html><body>Hi</body></html>')).toEqual({
      kind: "html",
    });
    expect(sniffFeedText('<!DOCTYPE rss [<!ENTITY a "b">]><rss/>')).toEqual({
      kind: "xml",
      unsafeEntity: true,
    });
    expect(sniffFeedText('{"ok":true,"data":[1,2,3]}')).toEqual({ kind: "unknown" });
    expect(sniffFeedText('{"version":"https://jsonfeed.org/version/1.1","items":[]}')).toEqual({
      kind: "json",
    });
  });

  it("cleans APOD navigation and repeated lead sentences", () => {
    const url = "https://apod.nasa.gov/apod/example.html";
    expect(cleanExcerpt("APOD Science APOD Today’s APOD Archive", "APOD: Mercury", url)).toBe("");
    const lead = "Astronomers found ancient ice inside Mercury craters.";
    expect(cleanExcerpt(lead + " " + lead, "", url)).toBe(lead);
    expect(cleanExcerpt(lead, lead, url)).toBe("");
  });
});
