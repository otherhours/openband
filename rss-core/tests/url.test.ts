import { describe, expect, it } from "vitest";
import { coerceInputUrl, isIP, isPublicIP, normalizeURL } from "../src/feeds/url.ts";

describe("url & SSRF checks", () => {
  it("normalizes public URLs and strips tracker parameters", () => {
    expect(
      normalizeURL("https://Example.org/path?q=local&utm_source=rss&fbclid=abc#start"),
    ).toBe("https://example.org/path?q=local");
    expect(
      normalizeURL("../stories/1", "https://example.org/news/feed.xml"),
    ).toBe("https://example.org/stories/1");
    expect(coerceInputUrl("platformer.news")).toBe("https://platformer.news/");
    expect(coerceInputUrl("on.substack.com/feed")).toBe("https://on.substack.com/feed");
    expect(normalizeURL("https://notlocal.example/")).toBe("https://notlocal.example/");
  });

  it("rejects non-public destinations, obfuscated IPs, credentials, and custom ports", () => {
    const blocked = [
      "http://localhost",
      "http://127.0.0.1/feed",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://100.64.0.1/",
      "http://192.168.1.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:172.16.0.1]/",
      "http://[fe80::1]/",
      "http://[2002:7f00:1::1]/",
      "http://printer.local/feed",
      "https://HOME.ARPA./",
      "https://news.home.arpa/",
      "https://user:pass@example.com/feed",
      "https://example.com:8443/feed",
      "file:///etc/passwd",
      "data:text/html,x",
      "javascript:alert(1)",
      "https://exa\tmple.org/",
    ];
    for (const url of blocked) {
      expect(normalizeURL(url), url).toBe("");
    }
  });

  it("classifies public and non-public IPs accurately without node:net", () => {
    expect(isIP("8.8.8.8")).toBe(4);
    expect(isIP("2606:4700:4700::1111")).toBe(6);
    expect(isIP("::ffff:127.0.0.1")).toBe(6);
    expect(isIP("01.2.3.4")).toBe(0);
    expect(isIP("example.com")).toBe(0);

    expect(isPublicIP("8.8.8.8")).toBe(true);
    expect(isPublicIP("2606:4700:4700::1111")).toBe(true);

    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.1.2",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.0.2.2",
      "192.168.1.1",
      "198.18.2.3",
      "224.0.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "2001:db8::1",
      "2002:7f00:1::1",
      "3fff::1",
    ]) {
      expect(isPublicIP(ip), ip).toBe(false);
    }
  });
});
