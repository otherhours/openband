/** Read limited public RSS/Atom sources and preserve publisher-provided article text. */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { decodeXML } from "npm:entities@4.5.0";
import { XMLParser, XMLValidator } from "npm:fast-xml-parser@5.11.2";
import { Parser as HTMLParser } from "npm:htmlparser2@12.0.0";

export interface FeedInput {
  name: string;
  url: string;
  topic: string;
  etag?: string | null;
  modified?: string | null;
}

export interface ArticleInput {
  url: string;
  author?: string | null;
  publisher: string;
  domain: string;
  title: string;
  excerpt: string;
  body: string;
  image: string;
  topic: string;
  published: string;
  first_seen: string;
  resolved: number;
}

interface PublicFetchOptions {
  method?: "GET" | "HEAD";
  headers?: HeadersInit;
  timeoutMs?: number;
  limit?: number;
  partial?: boolean;
  allowedHosts?: ReadonlySet<string>;
  allowURL?: (url: URL) => boolean;
}

interface PublicResponse {
  status: number;
  headers: Headers;
  body: Uint8Array;
  url: string;
}

const FEED_LIMIT = 4 * 1024 * 1024;
const ARTICLE_LIMIT = 512 * 1024;
const ARTICLE_COUNT = 45;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const REQUEST_HEADERS = new Set([
  "accept",
  "accept-language",
  "if-none-match",
  "if-modified-since",
]);
const ALLOWED_TOPICS = [
  "World",
  "U.S.",
  "Politics",
  "Business",
  "Technology",
  "Science",
  "Climate",
  "Culture",
  "Sports",
];
const DEDICATED_TOPICS = new Set([
  "Technology",
  "Science",
  "Culture",
  "Sports",
  "Business",
  "Climate",
]);
const TOPIC_WORDS = new Map<string, RegExp>([
  [
    "Technology",
    /\b(ai|software|tech|robots?|cyber\w*|apple|google|mozilla|chips?|privacy|openai|microsoft|artificial intelligence)\b/i,
  ],
  [
    "Science",
    /\b(nasa|scientists?|space|astronom\w*|telescope|researchers?|asteroid|planet|moon|spacex)\b/i,
  ],
  [
    "Climate",
    /\b(climate|warming|flood\w*|wildfires?|carbon|heatwave|emissions|hurricane)\b/i,
  ],
  [
    "Business",
    /\b(markets?|stocks?|inflation|rates?|economy|earnings|oil prices|tariffs?)\b/i,
  ],
  [
    "Politics",
    /\b(elections?|votes?|congress|senate|parliament|campaign|ballot)\b/i,
  ],
  [
    "Culture",
    /\b(books?|movies?|festival|music|film|cinema|museum|novel|oscars)\b/i,
  ],
  [
    "Sports",
    /\b(nfl|nhl|nba|fifa|football|olympics|world cup|premier league|mlb)\b/i,
  ],
]);
const WRAPPERS = new Set([
  "news.google.com",
  "news.yahoo.com",
  "smartnews.com",
  "flipboard.com",
  "l.smartnews.com",
  "feedproxy.google.com",
  "r.smartnews.com",
  "l.facebook.com",
  "feedburner.com",
  "link.reuters.com",
  "rss.app",
  "t.co",
  "nyti.ms",
  "bit.ly",
  "trib.al",
]);
const PUBLISHER_NAMES: Record<string, string> = {
  "bbc.co.uk": "BBC News",
  "bbc.com": "BBC News",
  "bbci.co.uk": "BBC News",
  "theguardian.com": "The Guardian",
  "aljazeera.com": "Al Jazeera",
  "npr.org": "NPR",
  "pbs.org": "PBS News",
  "nytimes.com": "The New York Times",
  "arstechnica.com": "Ars Technica",
  "wired.com": "Wired",
  "nasa.gov": "NASA",
  "eff.org": "EFF",
};
const TRACKERS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "oc",
  "cmpid",
  "guccounter",
  "gaa_at",
  "gaa_n",
  "gaa_ts",
  "gaa_sig",
  "ito",
  "at_medium",
  "at_campaign",
  "at_link_id",
]);
const TAGS = new Set([
  "p",
  "div",
  "br",
  "strong",
  "em",
  "b",
  "i",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h2",
  "h3",
  "h4",
  "pre",
  "code",
  "a",
  "figure",
  "figcaption",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "sup",
  "sub",
  "dl",
  "dt",
  "dd",
  "span",
  "img",
]);
const DROP = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
]);
const INLINE = new Set([
  "a",
  "span",
  "b",
  "i",
  "em",
  "strong",
  "code",
  "sup",
  "sub",
]);
const VOID = new Set(["br", "hr", "img"]);

export function timestamp(moment = new Date()): string {
  return moment.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

const nonPublicV4: [number, number][] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc0586300, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 3],
];

export function isPublicIP(address: string): boolean {
  if (isIP(address) === 4) {
    const value = address.split(".").reduce(
      (result, piece) => ((result << 8) | Number(piece)) >>> 0,
      0,
    );
    return nonPublicV4.every(([start, mask]) =>
      (value >>> (32 - mask)) !== (start >>> (32 - mask))
    );
  }
  if (isIP(address) !== 6) return false;
  const [first, second] = address.split(":");
  const hi = Number.parseInt(first, 16);
  const lo = Number.parseInt(second || "0", 16);
  // Start with global unicast and avoid special-use and tunneling prefixes.
  return hi >= 0x2000 && hi < 0x4000 && hi !== 0x2002 &&
    !(hi === 0x3fff && lo < 0x1000) &&
    !(hi === 0x2001 && (lo < 0x200 || lo === 0xdb8));
}

function addressHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

const NON_PUBLIC_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "invalid",
  "test",
  "onion",
  "home.arpa",
];

function possiblePublicHost(host: string): boolean {
  if (isIP(host)) return isPublicIP(host);
  const name = host.toLowerCase();
  return name.includes(".") &&
    !NON_PUBLIC_SUFFIXES.some((suffix) =>
      name === suffix || name.endsWith("." + suffix)
    );
}

function parseURL(input: string, base?: string): URL | null {
  const source = input.trim();
  if (!source) return null;
  for (const character of source) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127 || character === "\\") return null;
  }
  try {
    const url = new URL(source, base || undefined);
    if (
      !["http:", "https:"].includes(url.protocol) || !url.hostname ||
      url.username || url.password ||
      (url.port && url.port !== "80" && url.port !== "443")
    ) return null;
    return url;
  } catch {
    return null;
  }
}

export function normalizeURL(input: string, base?: string): string {
  const url = parseURL(input, base);
  if (!url || !possiblePublicHost(addressHost(url))) return "";
  if (url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  for (const name of new Set(url.searchParams.keys())) {
    const key = name.toLowerCase();
    if (key.startsWith("utm_") || TRACKERS.has(key)) {
      url.searchParams.delete(name);
    }
  }
  url.hash = "";
  return url.href;
}

function domain(url: string): string {
  return url ? addressHost(new URL(url)).replace(/^www\./, "") : "";
}

function publisherName(host: string): string | undefined {
  const known = Object.keys(PUBLISHER_NAMES).find((candidate) =>
    candidate === host || host.endsWith("." + candidate)
  );
  return known ? PUBLISHER_NAMES[known] : undefined;
}

export function publisherKey(host: string): string {
  return publisherName(host) ?? host;
}

function isWrapper(url: string): boolean {
  const host = domain(url);
  return WRAPPERS.has(host) || host.endsWith(".feedburner.com");
}

async function resolvePublicAddresses(
  host: string,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  if (!possiblePublicHost(host)) {
    throw new Error("This URL must point to a public Internet host.");
  }
  if (isIP(host)) return [host];
  let stop: (() => void) | undefined;
  try {
    const expired = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
    });
    const addresses = [
      ...new Set((await Promise.race([
        lookup(host, { all: true }),
        expired,
      ])).map(({ address }) => address)),
    ];
    if (
      !addresses.length || addresses.some((address) => !isPublicIP(address))
    ) {
      throw new Error("This URL must point to a public Internet host.");
    }
    return addresses;
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}

function closeSocket(socket: Deno.Conn | undefined): void {
  try {
    socket?.close();
  } catch { /* already closed */ }
}

/** Bound a pending socket operation and dispose of any late connection. */
async function waitForSocket<T extends Deno.Conn>(
  pending: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let expire: (() => void) | undefined;
  try {
    const available = pending.then((socket) => {
      if (signal.aborted) closeSocket(socket);
      signal.throwIfAborted();
      return socket;
    });
    const aborted = new Promise<never>((_, reject) => {
      expire = () => reject(signal.reason);
      signal.addEventListener("abort", expire, { once: true });
      if (signal.aborted) expire();
    });
    return await Promise.race([available, aborted]);
  } finally {
    if (expire) signal.removeEventListener("abort", expire);
  }
}

async function connect(
  url: URL,
  signal: AbortSignal,
): Promise<{ socket: Deno.Conn; close: () => void }> {
  const host = addressHost(url);
  const tls = url.protocol === "https:";
  const addresses = (await resolvePublicAddresses(host, signal))
    .sort((left, right) => isIP(left) - isIP(right));
  const failures = new Set<string>();
  for (const address of addresses.slice(0, 4)) {
    signal.throwIfAborted();
    let socket: Deno.Conn | undefined;
    const abort = () => closeSocket(socket);
    const close = () => {
      signal.removeEventListener("abort", abort);
      closeSocket(socket);
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      // Dial the verified literal. Apply SNI and certificate validation to the
      // original hostname on that same connection.
      const tcp = await waitForSocket(
        Deno.connect({
          hostname: address,
          port: url.port ? Number(url.port) : tls ? 443 : 80,
        }),
        signal,
      );
      socket = tcp;
      if (tls) {
        const secure = await waitForSocket(
          Deno.startTls(tcp, {
            hostname: host,
            alpnProtocols: ["http/1.1"],
          }),
          signal,
        );
        socket = secure;
        await secure.handshake();
      }
      signal.throwIfAborted();
      return { socket, close };
    } catch (error) {
      close();
      signal.throwIfAborted();
      for (const kind of connectionFailureKinds(error)) failures.add(kind);
    }
  }
  const detail = failures.size ? ` (${[...failures].join(", ")})` : "";
  throw new Error(`Could not connect to the publisher${detail}.`);
}

/** Report identifiers only. Underlying errors can contain request information. */
export function connectionFailureKinds(error: unknown, depth = 0): string[] {
  if (depth > 2 || error === null || typeof error !== "object") return [];
  const { code, name, cause, errors } = error as {
    code?: unknown;
    name?: unknown;
    cause?: unknown;
    errors?: unknown;
  };
  const codes = Array.isArray(errors)
    ? errors.slice(0, 4).flatMap((nested) =>
      connectionFailureKinds(nested, depth + 1)
    )
    : [];
  codes.push(...connectionFailureKinds(cause, depth + 1));
  if (typeof code === "string" && /^[A-Z][A-Z0-9_]{2,50}$/.test(code)) {
    codes.unshift(code);
  }
  if (codes.length) return [...new Set(codes)].slice(0, 4);
  return typeof name === "string" &&
      /^(?:TypeError|RangeError|NetworkError|NotSupported|PermissionDenied|NotCapable|ConnectionRefused|ConnectionReset|InvalidData)$/
        .test(name)
    ? [name]
    : ["unclassified"];
}

const HEADER_LIMIT = 32_768;
const EOL = 10;
const CR = 13;
const textEncoder = new TextEncoder();
type ByteReader = { read(buffer: Uint8Array): Promise<number | null> };

class SocketReader {
  private buffer = new Uint8Array(16 * 1024);
  private start = 0;
  private end = 0;

  constructor(private connection: ByteReader) {}

  private async readable(): Promise<boolean> {
    while (this.start === this.end) {
      this.start = this.end = 0;
      const bytes = await this.connection.read(this.buffer);
      if (bytes === null) return false;
      this.end = bytes;
    }
    return true;
  }

  async line(limit: number): Promise<string> {
    const bytes: number[] = [];
    while (await this.readable()) {
      const current = this.buffer.subarray(this.start, this.end);
      const newline = current.indexOf(EOL);
      const count = newline >= 0 ? newline : current.length;
      if (bytes.length + count > limit) {
        throw new Error("Publisher sent an oversized HTTP header.");
      }
      for (let index = 0; index < count; index++) bytes.push(current[index]);
      this.start += count;
      if (newline >= 0) {
        this.start++;
        if (bytes.pop() !== CR) {
          throw new Error("Invalid publisher HTTP line ending.");
        }
        return String.fromCharCode(...bytes);
      }
    }
    throw new Error("Publisher returned an incomplete HTTP response.");
  }

  async *take(size = Infinity): AsyncGenerator<Uint8Array> {
    let remaining = size;
    while (remaining > 0 && await this.readable()) {
      const count = Math.min(this.end - this.start, remaining);
      const chunk = this.buffer.slice(this.start, this.start + count);
      this.start += count;
      remaining -= count;
      yield chunk;
    }
    if (remaining > 0 && Number.isFinite(size)) {
      throw new Error("Publisher returned an incomplete HTTP body.");
    }
  }
}

async function responseHead(
  reader: SocketReader,
): Promise<{ status: number; headers: Headers }> {
  // Some origins send an informational response before their actual response.
  for (let interim = 0; interim < 5; interim++) {
    const first = await reader.line(HEADER_LIMIT);
    const statusLine = /^HTTP\/1\.[01] ([1-5]\d\d)(?: |$)/.exec(first);
    if (!statusLine) throw new Error("Invalid publisher HTTP response.");
    let remaining = HEADER_LIMIT - first.length - 2;
    const headers = new Headers();
    while (true) {
      if (remaining < 2) {
        throw new Error("Publisher sent oversized HTTP headers.");
      }
      const line = await reader.line(remaining - 1);
      remaining -= line.length + 2;
      if (!line) break;
      const split = line.indexOf(":");
      if (split < 1) throw new Error("Invalid publisher HTTP header.");
      headers.append(line.slice(0, split), line.slice(split + 1));
    }
    const status = Number(statusLine[1]);
    if (status >= 200) return { status, headers };
  }
  throw new Error("Publisher returned too many informational responses.");
}

async function* framedBody(
  reader: SocketReader,
  headers: Headers,
): AsyncGenerator<Uint8Array> {
  const transfer = headers.get("transfer-encoding")?.toLowerCase();
  if (transfer) {
    if (transfer !== "chunked") {
      throw new Error("Unsupported publisher transfer encoding.");
    }
    while (true) {
      const line = await reader.line(1024);
      const chunkSize = /^([0-9a-f]{1,12})(?:;.*)?$/i.exec(line);
      if (!chunkSize) throw new Error("Invalid publisher HTTP chunk.");
      const length = Number.parseInt(chunkSize[1], 16);
      if (!length) return;
      yield* reader.take(length);
      if (await reader.line(2)) {
        throw new Error("Invalid publisher HTTP chunk ending.");
      }
    }
  }

  const lengthHeader = headers.get("content-length");
  if (lengthHeader === null) {
    yield* reader.take();
    return;
  }
  const sizes = lengthHeader.split(",").map((value) => value.trim());
  const size = Number(sizes[0]);
  if (
    !/^\d+$/.test(sizes[0]) || !Number.isSafeInteger(size) ||
    sizes.some((value) => value !== sizes[0])
  ) throw new Error("Invalid publisher Content-Length.");
  yield* reader.take(size);
}

async function* capCompressed(
  chunks: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  let bytes = 0;
  for await (const chunk of chunks) {
    if ((bytes += chunk.length) > FEED_LIMIT) {
      throw new Error("Response exceeds the size limit.");
    }
    yield chunk;
  }
}

async function readBody(
  reader: SocketReader,
  status: number,
  headers: Headers,
  options: PublicFetchOptions,
): Promise<Uint8Array> {
  const limit = options.limit ?? FEED_LIMIT;
  if (options.method === "HEAD" || !limit || status === 204 || status === 304) {
    return new Uint8Array();
  }
  const encoding = headers.get("content-encoding")?.toLowerCase();
  const contentLength = Number(headers.get("content-length"));
  const uncompressed = !encoding || encoding === "identity";
  if (
    !options.partial && uncompressed && !headers.has("transfer-encoding") &&
    contentLength > limit
  ) throw new Error("Response exceeds the size limit.");
  const decoder = encoding === "br"
    ? createBrotliDecompress()
    : encoding === "gzip" || encoding === "x-gzip"
    ? createGunzip()
    : encoding === "deflate"
    ? createInflate()
    : null;
  if (!uncompressed && !decoder) {
    throw new Error("Unsupported response encoding.");
  }

  const chunks = framedBody(reader, headers);
  const source = decoder ? Readable.from(capCompressed(chunks)) : null;
  if (source && decoder) source.on("error", (error) => decoder.destroy(error));
  const stream: AsyncIterable<Uint8Array> = source && decoder
    ? source.pipe(decoder)
    : chunks;
  const output: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      if (!options.partial && size + chunk.length > limit) {
        throw new Error("Response exceeds the size limit.");
      }
      const accepted = chunk.subarray(0, limit - size);
      output.push(accepted);
      size += accepted.length;
      if (options.partial && size === limit) break;
    }
  } finally {
    decoder?.destroy();
    source?.destroy();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of output) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}

async function writeRequest(
  socket: Deno.Conn,
  url: URL,
  options: PublicFetchOptions,
): Promise<void> {
  const headers = new Headers({
    host: url.host,
    connection: "close",
    "accept-encoding": "identity",
    "user-agent": "Openband/1.0 (personal RSS reader)",
  });
  for (const [name, value] of new Headers(options.headers)) {
    if (REQUEST_HEADERS.has(name)) headers.set(name, value);
  }
  const headerLines = [...headers].map(([name, value]) =>
    `${name}: ${value}\r\n`
  ).join("");
  const request = textEncoder.encode(
    `${
      options.method ?? "GET"
    } ${url.pathname}${url.search} HTTP/1.1\r\n${headerLines}\r\n`,
  );
  for (let offset = 0; offset < request.length;) {
    const bytes = await socket.write(request.subarray(offset));
    if (!bytes) throw new Error("Publisher closed the HTTP connection.");
    offset += bytes;
  }
}

/** Used by the live transport and the in-memory HTTP framing checks. */
export async function readPublisherResponse(
  socket: ByteReader,
  options: PublicFetchOptions = {},
): Promise<Omit<PublicResponse, "url">> {
  const reader = new SocketReader(socket);
  const { status, headers } = await responseHead(reader);
  const redirect = REDIRECTS.has(status) && headers.has("location");
  return {
    status,
    headers,
    body: redirect
      ? new Uint8Array()
      : await readBody(reader, status, headers, options),
  };
}

export async function publicFetch(
  input: string,
  options: PublicFetchOptions = {},
): Promise<PublicResponse> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 6500);
  let url = parseURL(input);
  const httpsOnly = !!options.allowedHosts && url?.protocol === "https:";
  for (let hop = 0; hop < 6; hop++) {
    if (
      !url || (httpsOnly && url.protocol !== "https:") ||
      (options.allowedHosts && !options.allowedHosts.has(addressHost(url))) ||
      (options.allowURL && !options.allowURL(url))
    ) {
      throw new Error("Invalid public URL.");
    }
    const { socket, close } = await connect(url, signal);
    try {
      await writeRequest(socket, url, options);
      const response = await readPublisherResponse(socket, options);
      const destination = response.headers.get("location");
      if (REDIRECTS.has(response.status) && destination) {
        url = parseURL(destination, url.href);
        continue;
      }
      return { ...response, url: url.href };
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      close();
    }
  }
  throw new Error("Too many redirects.");
}

function escapeHTML(value: string): string {
  return value.replace(/[&<>"']/g, (char) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[char] ?? char);
}

export function sanitizeMarkup(
  input: string,
  base?: string,
): { html: string; text: string; image: string } {
  const output: string[] = [];
  const words: string[] = [];
  const drop: string[] = [];
  const open: string[] = [];
  let image = "";
  const parser = new HTMLParser({
    onopentag(tag, attrs) {
      if (DROP.has(tag)) drop.push(tag);
      if (drop.length || !TAGS.has(tag)) return;
      let attributes = "";
      if (tag === "a") {
        const href = normalizeURL(attrs.href ?? "", base);
        if (href) {
          attributes = ` href="${
            escapeHTML(href)
          }" target="_blank" rel="noopener noreferrer"`;
        }
      }
      if (tag === "img") {
        const src = normalizeURL(attrs.src ?? "", base);
        if (
          !src ||
          (/^\d{1,5}$/.test(attrs.width ?? "") && Number(attrs.width) < 120)
        ) return;
        image ||= src;
        attributes = ` src="${escapeHTML(src)}" alt="${
          escapeHTML(attrs.alt ?? "")
        }" loading="lazy" referrerpolicy="no-referrer"`;
      }
      output.push(`<${tag}${attributes}>`);
      if (!VOID.has(tag)) open.push(tag);
      if (!INLINE.has(tag)) words.push(" ");
    },
    onclosetag(tag) {
      if (drop.length) {
        if (drop.at(-1) === tag) drop.pop();
        return;
      }
      if (open.at(-1) === tag) {
        open.pop();
        output.push(`</${tag}>`);
        if (!INLINE.has(tag)) words.push(" ");
      }
    },
    ontext(text) {
      if (drop.length) return;
      output.push(escapeHTML(text));
      words.push(text);
    },
  }, { decodeEntities: true });
  parser.end(input);
  while (open.length) output.push(`</${open.pop()}>`);
  return {
    html: output.join(""),
    text: words.join("").replace(/\s+/g, " ").trim(),
    image,
  };
}

type Attributes = Record<string, string>;
type XMLNode = Record<string, XMLNode[] | Attributes | string | undefined> & {
  ":@"?: Attributes;
};

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
  cdataPropName: "#cdata",
  trimValues: false,
});

function xmlKey(node: XMLNode): string {
  return Object.keys(node).find((key) => key !== ":@") ?? "";
}

function array(value: unknown): XMLNode[] {
  return Array.isArray(value) ? value as XMLNode[] : [];
}

function children(node: XMLNode | undefined): XMLNode[] {
  return node ? array(node[xmlKey(node)]) : [];
}

function localName(node: XMLNode): string {
  return xmlKey(node).split(":").at(-1)?.toLowerCase() ?? "";
}

function hasTag(node: XMLNode): boolean {
  return /^[A-Za-z_]/.test(xmlKey(node));
}

function child(
  node: XMLNode | undefined,
  ...names: string[]
): XMLNode | undefined {
  return children(node).find((candidate) =>
    names.includes(localName(candidate))
  );
}

function attr(node: XMLNode | undefined, key: string): string {
  const attrs = node?.[":@"];
  return attrs && Object.hasOwn(attrs, key) ? decodeXML(attrs[key]) : "";
}

function xmlContents(
  node: XMLNode | undefined,
  nested = false,
  depth = 0,
): string {
  if (depth > 24) return "";
  return children(node).map((part) => {
    const key = xmlKey(part);
    if (key === "#text") {
      const value = decodeXML(String(part[key] ?? ""));
      return nested ? escapeHTML(value) : value;
    }
    if (key === "#cdata") {
      const value = array(part[key]).map((entry) =>
        String(entry["#text"] ?? "")
      ).join("");
      return nested ? escapeHTML(value) : value;
    }
    if (!hasTag(part)) return "";
    const name = localName(part);
    const attributes = ["href", "src", "alt", "width"].map((attribute) => {
      const value = attr(part, attribute);
      return value ? ` ${attribute}="${escapeHTML(value)}"` : "";
    }).join("");
    return `<${name}${attributes}>${
      xmlContents(part, true, depth + 1)
    }</${name}>`;
  }).join("");
}

function withBase(node: XMLNode, base: string): string {
  return parseURL(attr(node, "xml:base"), base)?.href ?? base;
}

function alternate(node: XMLNode, base: string): string {
  for (const link of children(node)) {
    if (
      localName(link) !== "link" ||
      !["", "alternate"].includes(attr(link, "rel"))
    ) continue;
    const candidate = normalizeURL(
      attr(link, "href") || xmlContents(link),
      withBase(link, base),
    );
    if (candidate) return candidate;
  }
  return "";
}

function imageFor(item: XMLNode, base: string): string {
  const candidates = children(item).flatMap((node) =>
    localName(node) === "group" ? children(node) : [node]
  );
  for (const node of candidates) {
    const tag = localName(node);
    const media = ["thumbnail", "content"].includes(tag) &&
      xmlKey(node).includes(":") &&
      (attr(node, "medium") || "image") === "image" &&
      (attr(node, "type") || "image/").startsWith("image/");
    const enclosure = ["link", "enclosure"].includes(tag) &&
      attr(node, "type").startsWith("image/");
    if (!media && !enclosure) continue;
    const url = normalizeURL(attr(node, "url") || attr(node, "href"), base);
    if (url) return url;
  }
  return "";
}

function directPublisher(
  link: string,
  original: string,
): { url: string; resolved: boolean } {
  if (original && !isWrapper(original)) {
    return { url: original, resolved: true };
  }
  if (!link || !isWrapper(link)) {
    const url = link || original;
    return { url, resolved: !isWrapper(url) };
  }
  for (const [name, value] of new URL(link).searchParams) {
    if (!["url", "u", "target", "redirect"].includes(name)) continue;
    const candidate = normalizeURL(value);
    if (candidate && !isWrapper(candidate)) {
      return { url: candidate, resolved: true };
    }
  }
  if (domain(link) === "news.google.com") {
    try {
      const token = new URL(link).pathname.split("/").filter(Boolean).at(-1) ??
        "";
      const decoded = atob(token.replace(/-/g, "+").replace(/_/g, "/"));
      const candidate = normalizeURL(
        decoded.match(/https?:\/\/[!-~]+/)?.[0] ?? "",
      );
      if (candidate && !isWrapper(candidate)) {
        return { url: candidate, resolved: true };
      }
    } catch {
      // New Google News tokens are often opaque.
    }
  }
  return { url: link, resolved: false };
}

async function followWrapper(url: string): Promise<string> {
  try {
    let response = await publicFetch(url, {
      method: "HEAD",
      timeoutMs: 1500,
      limit: 0,
    });
    if ([400, 403, 405].includes(response.status) && isWrapper(response.url)) {
      response = await publicFetch(url, { timeoutMs: 1500, limit: 0 });
    }
    const final = normalizeURL(response.url);
    const host = domain(final);
    if (
      final && !isWrapper(final) && host !== "google.com" &&
      !host.endsWith(".google.com")
    ) {
      return final;
    }
  } catch {
    // Keep the source link when its publisher could not be confirmed.
  }
  return "";
}

/** Resolve feed redirectors before looking for a publisher archive capture. */
export async function publisherArticleURL(input: string): Promise<string> {
  const link = directPublisher(normalizeURL(input), "");
  return link.resolved || !link.url ? link.url : await followWrapper(link.url);
}

function categorize(
  title: string,
  categories: string[],
  fallback: string,
): string {
  const exact = ALLOWED_TOPICS.find((topic) =>
    categories.some((category) =>
      topic.toLowerCase() === category.trim().toLowerCase()
    )
  );
  if (exact) return exact;
  if (!DEDICATED_TOPICS.has(fallback)) {
    const keywords = [title, ...categories].join(" ");
    for (const [topic, pattern] of TOPIC_WORDS) {
      if (pattern.test(keywords)) return topic;
    }
  }
  return fallback;
}

export function cleanExcerpt(value: string, title: string, url: string, body = ""): string {
  let text = value.trim();
  if (/\blive(?:\s+(?:news|updates|blog))?\s*$/i.test(title) && /(?:[–—|]| - )\s*[^–—|]*\blive/i.test(title)) {
    const subject = title.split(/\s+[–—|-]\s+/)[0].toLowerCase();
    const subjectWords = new Set(subject.match(/[a-z]{4,}/g) ?? []);
    for (const word of ["says", "after", "with", "will", "from", "over", "that", "this", "have", "before"]) subjectWords.delete(word);
    const sections = text.split(/\b(Sign up for|Hello and welcome|Elsewhere|Meanwhile|Continue reading)\b/i, 2);
    const entry = sections[0].split(/(?<=[.!?])\s+/)[0].trim();
    const matches = new Set((entry.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(word => subjectWords.has(word)));
    // A merged live-blog teaser has no trustworthy boundary. Omit it unless
    // the first complete sentence independently matches the headline.
    if (matches.size < 2 || (!/[.!?]$/.test(entry) && !/^(elsewhere|meanwhile)$/i.test(sections[1] ?? "")) || /…$|[’”]\s+[A-Z]/.test(entry)) return "";
    text = entry;
  }
  if (/^https?:\/\/(?:apod\.)?nasa\.gov\/apod\//i.test(url) || /^APOD:/i.test(title)) {
    const explanationPattern = /\bExplanation:\s*(.+?)(?=\s+(?:Tomorrow.s picture|Authors? & Editors?):|$)/i;
    const plainBody = body.includes("<") ? sanitizeMarkup(body, url).text : body;
    const explanation = text.match(explanationPattern) || plainBody.match(explanationPattern);
    if (explanation) {
      const sentences = explanation[1].trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
      text = sentences.find(sentence => sentence.length >= 45 && /\.$/.test(sentence) && !/^(That is what|Technically, this means)/i.test(sentence)) ??
        sentences.find(sentence => !sentence.endsWith("?")) ?? "";
    }
    else if (/APOD Science APOD|Today.s APOD Archive|Discover the cosmos!/i.test(text)) return "";
  }
  // Strip a repeated headline only at a word boundary.
  if (title && text.toLowerCase().startsWith(title.toLowerCase())) {
    const tail = text.slice(title.length);
    if (!tail || /^[\s.:–—-]/.test(tail)) text = tail.replace(/^[\s.:–—-]+/, "");
  }
  const sentences = text.split(/(?<=[.!?])\s+/, 2);
  if (sentences.length > 1) {
    const words = (sentence: string) => new Set(sentence.toLowerCase().match(/[a-z0-9]{4,}/g));
    const first = words(sentences[0]);
    const second = words(sentences[1]);
    const shared = [...first].filter(word => second.has(word)).length;
    if (shared >= 5 && shared / Math.max(first.size, second.size) >= 0.75) text = sentences[0].trim();
  }
  return shorten(text);
}

function shorten(value: string): string {
  if (value.length <= 335) return value;
  const clipped = value.slice(0, 334);
  const end = clipped.lastIndexOf(" ");
  return (end > 230 ? clipped.slice(0, end) : clipped).replace(/[ ,;:]+$/, "") +
    "…";
}

function readDate(value: string, fallback: Date): string {
  const trimmed = value.trim();
  const bareISO = /^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/;
  const parsed = Date.parse(bareISO.test(trimmed) ? trimmed + "Z" : trimmed);
  return timestamp(Number.isFinite(parsed) ? new Date(parsed) : fallback);
}

interface ParseResult {
  name: string;
  records: ArticleInput[];
  unresolved: number[];
}

export function parseFeed(
  raw: string,
  url: string,
  feed: FeedInput,
  now = new Date(),
): ParseResult {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(raw)) {
    throw new Error("Feed declares XML entities or an unsupported doctype.");
  }
  if (XMLValidator.validate(raw) !== true) {
    throw new Error("This feed contains invalid XML.");
  }
  const root = array(xmlParser.parse(raw)).find(hasTag);
  const type = root && localName(root);
  if (!root || !type || !["rss", "rdf", "feed"].includes(type)) {
    throw new Error("This URL did not return an RSS or Atom feed.");
  }
  const rootBase = withBase(root, url);
  const container = child(root, "channel") ?? root;
  const base = withBase(container, rootBase);
  const name = sanitizeMarkup(xmlContents(child(container, "title"))).text
    .slice(0, 110);
  const items = children(type === "rdf" ? root : container).filter((entry) =>
    ["item", "entry"].includes(localName(entry))
  );
  const records: ArticleInput[] = [];
  const unresolved: number[] = [];
  for (const item of items.slice(0, ARTICLE_COUNT)) {
    const itemBase = withBase(item, base);
    const guid = child(item, "guid", "id");
    const permalink = attr(guid, "isPermaLink").toLowerCase() !== "false";
    const link = alternate(item, itemBase) ||
      (permalink ? normalizeURL(xmlContents(guid)) : "");
    const original = normalizeURL(
      xmlContents(child(item, "origlink", "originallink")),
      itemBase,
    );
    const source = child(item, "source");
    const sourceName = sanitizeMarkup(
      xmlContents(child(source, "title")) || xmlContents(source),
    )
      .text.slice(0, 110);
    const authorNode = child(item, "creator", "author");
    const byline = sanitizeMarkup(xmlContents(child(authorNode, "name") ?? authorNode)).text;
    // RSS author may be only an email address, or an email followed by a byline.
    const author = byline.includes("@") ? byline.match(/\(([^()@]+)\)\s*$/)?.[1] : byline;
    let title = sanitizeMarkup(xmlContents(child(item, "title"))).text.slice(
      0,
      400,
    );
    if (!title || !(link || original)) continue;
    const { url: canonical, resolved } = directPublisher(link, original);
    const host = domain(canonical);
    const rawSummary = xmlContents(
      child(item, "description", "summary", "abstract"),
    );
    const full = child(item, type === "feed" ? "content" : "encoded");
    const fullType = attr(full, "type").toLowerCase() ||
      (type === "feed" ? "text" : "html");
    const fullMarkup = xmlContents(full);
    const usable = !attr(full, "src") && fullMarkup.length <= ARTICLE_LIMIT &&
      [
        "html",
        "text",
        "xhtml",
        "text/html",
        "text/plain",
        "application/xhtml+xml",
      ].includes(fullType);
    const body = usable && fullMarkup
      ? sanitizeMarkup(
        ["text", "text/plain"].includes(fullType)
          ? "<p>" + escapeHTML(fullMarkup).replace(/\n\s*\n/g, "</p><p>") +
            "</p>"
          : fullMarkup,
        canonical,
      )
      : { html: "", text: "", image: "" };
    const summaryMarkup = sanitizeMarkup(rawSummary, canonical);
    const guardianParagraph = /(^|\.)theguardian\.com$/i.test(host)
      ? summaryMarkup.html.match(/<p>([\s\S]*?)<\/p>/i)?.[1] : undefined;
    const summary = (guardianParagraph ? sanitizeMarkup(guardianParagraph, canonical).text : summaryMarkup.text).replace(
      /\s*Continue reading\s*[.…]*$/i,
      "",
    );
    const teaser =
      /(continue reading|read (the )?(full|whole) (story|article)|…|\.{3})[.! ]*$/i
        .test(body.text);
    const categories = children(item).filter((node) =>
      localName(node) === "category"
    )
      .map((node) => attr(node, "term") || xmlContents(node));
    if (
      sourceName &&
      title.toLowerCase().endsWith(" - " + sourceName.toLowerCase())
    ) {
      title = title.slice(0, -(sourceName.length + 3));
    }
    if (!resolved) unresolved.push(records.length);
    records.push({
      url: canonical,
      author: author?.trim().slice(0, 180) || null,
      publisher: sourceName || publisherName(host) ||
        (resolved && (isWrapper(link) || isWrapper(url)) ? host : "") ||
        feed.name || name || host,
      domain: host,
      title,
      excerpt: cleanExcerpt(summary || body.text, title, canonical, body.text),
      body: body.text && !teaser ? body.html : "",
      image: imageFor(item, canonical) || body.image,
      topic: categorize(title, categories, feed.topic),
      published: readDate(
        xmlContents(child(item, "published", "pubdate", "date")) ||
          xmlContents(child(item, "updated")),
        now,
      ),
      first_seen: timestamp(now),
      resolved: Number(resolved),
    });
  }
  return { name: name || domain(url), records, unresolved };
}

function decodeFeed(bytes: Uint8Array, type: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  const leading = new TextDecoder().decode(bytes.subarray(0, 140));
  const charset =
    leading.match(/^\s*<\?xml\s+[^?]*encoding=["']([^"']+)/i)?.[1] ||
    type.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1];
  return new TextDecoder(charset || "utf-8").decode(bytes);
}

export async function fetchFeed(
  feed: FeedInput,
  options: { conditional?: boolean; now?: Date } = {},
): Promise<
  {
    name: string;
    records: ArticleInput[] | null;
    etag: string | null;
    modified: string | null;
  }
> {
  const headers = new Headers({
    accept:
      "application/atom+xml, application/rss+xml, application/xml, text/xml, */*",
  });
  if (options.conditional !== false) {
    if (feed.etag) headers.set("if-none-match", feed.etag);
    if (feed.modified) headers.set("if-modified-since", feed.modified);
  }
  const response = await publicFetch(feed.url, { headers, limit: FEED_LIMIT });
  const etag = response.headers.get("etag");
  const modified = response.headers.get("last-modified");
  if (response.status === 304) {
    return {
      name: feed.name,
      records: null,
      etag: etag ?? feed.etag ?? null,
      modified: modified ?? feed.modified ?? null,
    };
  }
  if (response.status !== 200) {
    throw new Error(`Publisher returned HTTP ${response.status}.`);
  }
  const raw = decodeFeed(
    response.body,
    response.headers.get("content-type") ?? "",
  );
  const parsed = parseFeed(raw, response.url, feed, options.now);
  await Promise.all(
    parsed.unresolved.slice(0, 5).map(async (index) => {
      const article = parsed.records[index];
      const final = await followWrapper(article.url);
      if (final) {
        const host = domain(final);
        article.url = final;
        article.domain = host;
        if (article.publisher === (feed.name || parsed.name)) {
          article.publisher = publisherName(host) ?? host;
        }
        article.resolved = 1;
      }
    }),
  );
  return { name: parsed.name, records: parsed.records, etag, modified };
}
