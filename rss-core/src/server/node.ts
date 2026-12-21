/** Minimal standalone Node HTTP adapter wrapping dist/ and src/worker/index.ts with zero runtime npm deps. */
import { lookup } from "node:dns/promises";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type EdgeCache,
  handleApiRequest,
  type WaitUntilContext,
  type WorkerEnv,
} from "../worker/index.ts";

const HOST = process.env.HOST ?? "0.0.0.0";
const PORT = Number.parseInt(process.env.PORT ?? "8788", 10);
const DIST_DIR = resolve(
  process.env.DIST_DIR ?? resolve(fileURLToPath(new URL(".", import.meta.url)), "../dist"),
);
const MAX_CACHE_ENTRIES = 64;
const DEFAULT_CACHE_TTL_MS = 600_000;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webp": "image/webp",
};

interface CachedEntry {
  status: number;
  headers: [string, string][];
  body: Uint8Array;
  expiresAt: number;
}

class BoundedMemoryCache implements EdgeCache {
  private readonly store = new Map<string, CachedEntry>();

  private keyOf(req: Request): string {
    return req.url;
  }

  private parseMaxAgeMs(headers: Headers): number {
    const cc = headers.get("cache-control") ?? "";
    const match = cc.match(/s-maxage=(\d+)/i) ?? cc.match(/max-age=(\d+)/i);
    if (!match) return DEFAULT_CACHE_TTL_MS;
    const seconds = Number.parseInt(match[1], 10);
    return Number.isFinite(seconds) && seconds > 0
      ? Math.min(seconds * 1000, DEFAULT_CACHE_TTL_MS)
      : 0;
  }

  async match(req: Request): Promise<Response | undefined> {
    const key = this.keyOf(req);
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for simple LRU eviction.
    this.store.delete(key);
    this.store.set(key, entry);
    const copy = new Uint8Array(entry.body.byteLength);
    copy.set(entry.body);
    return new Response(copy, { status: entry.status, headers: new Headers(entry.headers) });
  }

  async put(req: Request, response: Response): Promise<void> {
    const ttlMs = this.parseMaxAgeMs(response.headers);
    if (ttlMs <= 0) return;
    const key = this.keyOf(req);
    const body = new Uint8Array(await response.arrayBuffer());
    const headers: [string, string][] = [];
    response.headers.forEach((value, name) => {
      headers.push([name, value]);
    });
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, {
      status: response.status,
      headers,
      body,
      expiresAt: Date.now() + ttlMs,
    });
  }
}

const memoryCache = new BoundedMemoryCache();
const env: WorkerEnv = {
  ALLOW_CORS_ORIGINS: process.env.ALLOW_CORS_ORIGINS,
};
const ctx: WaitUntilContext = {
  waitUntil(promise) {
    void promise.catch((err) => {
      console.error("[rss-core] background task error:", err);
    });
  },
};

async function dnsGuard(host: string): Promise<string[]> {
  const results = await lookup(host, { all: true });
  return [...new Set(results.map((entry) => entry.address))];
}

function setStaticSecurityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: http: data:; font-src 'self'; connect-src 'self' https: http:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
}

interface StaticAsset {
  bytes: Uint8Array;
  contentType: string;
  cacheControl: string;
}

async function loadStaticAssets(rootDir: string): Promise<ReadonlyMap<string, StaticAsset>> {
  const assets = new Map<string, StaticAsset>();

  async function walk(dir: string, urlPrefix: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const urlPath = `${urlPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(fullPath, urlPath);
      } else if (entry.isFile()) {
        const bytes = await readFile(fullPath);
        const ext = extname(entry.name).toLowerCase();
        const isImmutable = urlPath.startsWith("/assets/") || urlPath.startsWith("/fonts/");
        assets.set(urlPath, {
          bytes,
          contentType: MIME_TYPES[ext] ?? "application/octet-stream",
          cacheControl: isImmutable
            ? "public, max-age=31536000, immutable"
            : "public, max-age=0, must-revalidate",
        });
      }
    }
  }

  await walk(rootDir, "");
  return assets;
}

function serveStatic(
  pathname: string,
  assets: ReadonlyMap<string, StaticAsset>,
  res: ServerResponse,
): void {
  let decoded = "/";
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  if (
    pathname.split("/").includes("..") ||
    decoded.split("/").includes("..") ||
    decoded.includes("\0")
  ) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  const normalized = decoded === "/" ? "/index.html" : decoded.replace(/\/+$/, "");
  let asset = assets.get(normalized);
  if (!asset) {
    asset = assets.get(`${normalized}/index.html`);
  }
  if (!asset && !extname(normalized)) {
    asset = assets.get("/index.html");
  }
  if (!asset) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  setStaticSecurityHeaders(res);
  res.writeHead(200, {
    "Content-Type": asset.contentType,
    "Cache-Control": asset.cacheControl,
  });
  res.end(asset.bytes);
}

function toWebRequest(req: IncomingMessage): Request {
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  const url = `http://${host}${req.url || "/"}`;
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }
  return new Request(url, { method: req.method || "GET", headers });
}

const staticAssets = await loadStaticAssets(DIST_DIR);

const server = createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || `127.0.0.1:${PORT}`}`);

  if (reqUrl.pathname.startsWith("/api/")) {
    try {
      const apiRes = await handleApiRequest(toWebRequest(req), env, ctx, {
        fetchImpl: fetch,
        cache: memoryCache,
        dnsGuard,
      });
      res.statusCode = apiRes.status;
      apiRes.headers.forEach((value, name) => {
        res.setHeader(name, value);
      });
      const buffer = Buffer.from(await apiRes.arrayBuffer());
      res.end(buffer);
    } catch (err) {
      console.error("[rss-core] unhandled API error:", err);
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: { code: "upstream_network_error", message: "Internal error." } }));
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
    return;
  }

  const rawPath = (req.url || "/").split("?")[0];
  serveStatic(rawPath, staticAssets, res);
});

server.listen(PORT, HOST, () => {
  console.log(`[openband-rss] listening on http://${HOST}:${PORT} (dist=${DIST_DIR})`);
});
