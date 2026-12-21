import { describe, expect, it, vi } from "vitest";
import { handleApiRequest, type WaitUntilContext, type WorkerEnv } from "../src/worker/index.ts";

class MemoryCache implements Cache {
  private readonly store = new Map<string, Response>();

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    return this.store.get(key)?.clone();
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    this.store.set(key, response.clone());
  }

  async add(): Promise<void> {}
  async addAll(): Promise<void> {}
  async delete(request: RequestInfo | URL): Promise<boolean> {
    const key = typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    return this.store.delete(key);
  }
  async keys(): Promise<readonly Request[]> {
    return [];
  }
  async matchAll(): Promise<readonly Response[]> {
    return [];
  }
}

function makeCtx(): { ctx: WaitUntilContext; flush: () => Promise<void> } {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: { waitUntil: (p) => pending.push(p) },
    flush: async () => {
      await Promise.all(pending);
    },
  };
}

const SAMPLE_RSS =
  '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Test</title></channel></rss>';

describe("worker /api/feed & /api/discover", () => {
  it("blocks SSRF literals and redirect-to-private-IP before dialing target", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const env: WorkerEnv = {};

    for (const bad of [
      "http://localhost/feed",
      "http://169.254.169.254/latest/meta-data",
      "http://2130706433/",
      "http://[::ffff:127.0.0.1]/",
    ]) {
      const { ctx } = makeCtx();
      const res = await handleApiRequest(
        new Request(`https://rss.example.com/api/feed?url=${encodeURIComponent(bad)}`),
        env,
        ctx,
        { fetchImpl: fetchMock, cache: new MemoryCache() },
      );
      expect(res.status, bad).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("invalid_url");
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Public URL redirecting to cloud metadata IP must abort before dialing target.
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );
    const { ctx } = makeCtx();
    const redirectRes = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed"),
      env,
      ctx,
      { fetchImpl: fetchMock, cache: new MemoryCache() },
    );
    expect(redirectRes.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects >5 redirect hops with 502 too_many_redirects", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const n = Number(new URL(String(url)).searchParams.get("n") ?? "0");
      return new Response(null, {
        status: 302,
        headers: { Location: `https://pub.example/hop?n=${n + 1}` },
      });
    });
    const { ctx } = makeCtx();
    const res = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Fhop%3Fn%3D0"),
      {},
      ctx,
      { fetchImpl: fetchMock, cache: new MemoryCache() },
    );
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "too_many_redirects",
    );
  });

  it("rejects cross-site requests, non-GET methods, and enforces rate limiter", async () => {
    const { ctx } = makeCtx();
    const crossSite = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed", {
        headers: { "Sec-Fetch-Site": "cross-site" },
      }),
      {},
      ctx,
      { fetchImpl: vi.fn(), cache: new MemoryCache() },
    );
    expect(crossSite.status).toBe(403);
    expect(crossSite.headers.get("access-control-allow-origin")).toBeNull();

    const postRes = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed", {
        method: "POST",
      }),
      {},
      ctx,
      { fetchImpl: vi.fn(), cache: new MemoryCache() },
    );
    expect(postRes.status).toBe(405);

    const limitedRes = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed"),
      { FEED_RATE_LIMITER: { limit: async () => ({ success: false }) } },
      ctx,
      { fetchImpl: vi.fn(), cache: new MemoryCache() },
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("retry-after")).toBe("60");
  });

  it("rejects HTML, non-feed JSON, XXE XML, and streaming bodies > 4 MiB", async () => {
    const cases: Array<{ body: string; expectedStatus: number; expectedCode: string }> = [
      { body: "<!doctype html><html><body>Hi</body></html>", expectedStatus: 422, expectedCode: "html_not_feed" },
      { body: '{"ok":true,"data":[1,2,3]}', expectedStatus: 422, expectedCode: "not_a_feed" },
      { body: '<!DOCTYPE rss [<!ENTITY x "y">]><rss/>', expectedStatus: 422, expectedCode: "unsafe_xml" },
    ];
    for (const c of cases) {
      const { ctx } = makeCtx();
      const res = await handleApiRequest(
        new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed"),
        {},
        ctx,
        {
          fetchImpl: async () => new Response(c.body, { status: 200 }),
          cache: new MemoryCache(),
        },
      );
      expect(res.status).toBe(c.expectedStatus);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(c.expectedCode);
    }

    // Stream exceeding 4 MiB without Content-Length must abort and return 413.
    const hugeStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(1024 * 1024);
        for (let i = 0; i < 5; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    const { ctx } = makeCtx();
    const bigRes = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Fbig.xml"),
      {},
      ctx,
      {
        fetchImpl: async () => new Response(hugeStream, { status: 200 }),
        cache: new MemoryCache(),
      },
    );
    expect(bigRes.status).toBe(413);
    expect(((await bigRes.json()) as { error: { code: string } }).error.code).toBe("feed_too_large");
  });

  it("coalesces via edge cache, synthesizes weak ETag, and serves 304 on match", async () => {
    const cache = new MemoryCache();
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(SAMPLE_RSS, { status: 200, headers: { "Content-Type": "application/rss+xml" } }),
    );

    const firstCtx = makeCtx();
    const first = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed"),
      {},
      firstCtx.ctx,
      { fetchImpl: fetchMock, cache },
    );
    await firstCtx.flush();

    expect(first.status).toBe(200);
    expect(first.headers.get("x-cache")).toBe("MISS");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    expect(first.headers.get("access-control-allow-origin")).toBeNull();
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"[0-9a-f]{32}"$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const secondCtx = makeCtx();
    const second = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fpub.example%2Ffeed", {
        headers: { "If-None-Match": etag! },
      }),
      {},
      secondCtx.ctx,
      { fetchImpl: fetchMock, cache },
    );
    expect(second.status).toBe(304);
    expect(second.headers.get("x-cache")).toBe("HIT");
    expect((await second.arrayBuffer()).byteLength).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports cf-mitigated challenge and negative-caches it", async () => {
    const cache = new MemoryCache();
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response("<html><title>Just a moment...</title></html>", {
          status: 403,
          headers: { "cf-mitigated": "challenge" },
        }),
    );

    const firstCtx = makeCtx();
    const res = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fcf.example%2Ffeed"),
      {},
      firstCtx.ctx,
      { fetchImpl: fetchMock, cache },
    );
    await firstCtx.flush();
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "upstream_challenged",
    );

    const secondCtx = makeCtx();
    const cachedErr = await handleApiRequest(
      new Request("https://rss.example.com/api/feed?url=https%3A%2F%2Fcf.example%2Ffeed"),
      {},
      secondCtx.ctx,
      { fetchImpl: fetchMock, cache },
    );
    expect(cachedErr.status).toBe(502);
    expect(cachedErr.headers.get("x-cache")).toBe("HIT");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("autodiscovers /feed from HTML and falls back when <head> lacks <link>", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const u = String(input);
      if (u === "https://indie.example/") {
        return new Response("<!doctype html><html><head><title>Indie</title></head></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }
      if (u === "https://indie.example/feed") {
        return new Response(SAMPLE_RSS, {
          status: 200,
          headers: { "Content-Type": "application/rss+xml" },
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const { ctx } = makeCtx();
    const res = await handleApiRequest(
      new Request("https://rss.example.com/api/discover?url=https%3A%2F%2Findie.example%2F"),
      {},
      ctx,
      { fetchImpl: fetchMock, cache: new MemoryCache() },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { candidates: Array<{ url: string; format: string }> };
    expect(body.candidates).toEqual([
      { url: "https://indie.example/feed", title: "", format: "xml" },
    ]);
  });
});
