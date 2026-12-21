/** Unified RSS 2.0 / RDF 1.0 / Atom 1.0 / JSON Feed 1.0–1.1 parser (zero Node/Deno imports). */
import { decodeXML } from "entities";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { cleanExcerpt, escapeHTML, sanitizeMarkup } from "./sanitize.ts";
import { hasUnsafeXmlDeclaration } from "./sniff.ts";
import type { NormalizedFeed, NormalizedItem } from "./types.ts";
import { domain, isWrapper, normalizeURL, parseURL, publisherName } from "./url.ts";

export const MAX_ITEMS = 75;
const MAX_BODY_CHARS = 512 * 1024;

export function timestamp(moment = new Date()): string {
  return moment.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

function readDate(value: string, fallback: Date): string {
  const trimmed = value.trim();
  if (!trimmed) return timestamp(fallback);
  const bareISO = /^\d{4}-\d{2}-\d{2}T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/;
  const parsed = Date.parse(bareISO.test(trimmed) ? trimmed + "Z" : trimmed);
  return timestamp(Number.isFinite(parsed) ? new Date(parsed) : fallback);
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
  return Array.isArray(value) ? (value as XMLNode[]) : [];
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
    const attributes = ["href", "src", "alt", "width", "height"].map(
      (attribute) => {
        const value = attr(part, attribute);
        return value ? ` ${attribute}="${escapeHTML(value)}"` : "";
      },
    ).join("");
    return `<${name}${attributes}>${xmlContents(part, true, depth + 1)}</${name}>`;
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
    ) {
      continue;
    }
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
      // Newer Google News tokens are often opaque.
    }
  }
  return { url: link, resolved: false };
}

function isTeaserText(text: string): boolean {
  return /(continue reading|read (the )?(full|whole) (story|article)|…|\.{3})[.! ]*$/i
    .test(text);
}

export class FeedParseError extends Error {
  readonly code: "unsafe_xml" | "invalid_xml" | "not_a_feed";

  constructor(code: "unsafe_xml" | "invalid_xml" | "not_a_feed", message: string) {
    super(message);
    this.name = "FeedParseError";
    this.code = code;
  }
}

export function parseXmlFeed(
  raw: string,
  feedUrl: string,
  now = new Date(),
): NormalizedFeed {
  if (hasUnsafeXmlDeclaration(raw)) {
    throw new FeedParseError(
      "unsafe_xml",
      "Feed declares XML entities or an unsupported doctype.",
    );
  }
  if (XMLValidator.validate(raw) !== true) {
    throw new FeedParseError("invalid_xml", "This feed contains invalid XML.");
  }
  const root = array(xmlParser.parse(raw)).find(hasTag);
  const type = root && localName(root);
  if (!root || !type || !["rss", "rdf", "feed"].includes(type)) {
    throw new FeedParseError(
      "not_a_feed",
      "This URL did not return an RSS or Atom feed.",
    );
  }

  const rootBase = withBase(root, feedUrl);
  const container = child(root, "channel") ?? root;
  const base = withBase(container, rootBase);
  const feedTitle = sanitizeMarkup(xmlContents(child(container, "title"))).text
    .slice(0, 110);
  const siteUrl = alternate(container, base) || normalizeURL(base);
  const entries = children(type === "rdf" ? root : container).filter((entry) =>
    ["item", "entry"].includes(localName(entry))
  );

  const items: NormalizedItem[] = [];
  for (const item of entries.slice(0, MAX_ITEMS)) {
    const itemBase = withBase(item, base);
    const guidNode = child(item, "guid", "id");
    const guidText = xmlContents(guidNode).trim();
    const permalink = attr(guidNode, "isPermaLink").toLowerCase() !== "false";
    const link = alternate(item, itemBase) ||
      (permalink ? normalizeURL(guidText, itemBase) : "");
    const original = normalizeURL(
      xmlContents(child(item, "origlink", "originallink")),
      itemBase,
    );
    const source = child(item, "source");
    const sourceName = sanitizeMarkup(
      xmlContents(child(source, "title")) || xmlContents(source),
    ).text.slice(0, 110);
    const authorNode = child(item, "creator", "author");
    const byline = sanitizeMarkup(
      xmlContents(child(authorNode, "name") ?? authorNode),
    ).text;
    const author = byline.includes("@")
      ? byline.match(/\(([^()@]+)\)\s*$/)?.[1]
      : byline;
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
    const usable = !attr(full, "src") && fullMarkup.length <= MAX_BODY_CHARS &&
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
      ? summaryMarkup.html.match(/<p>([\s\S]*?)<\/p>/i)?.[1]
      : undefined;
    const summary = (
      guardianParagraph
        ? sanitizeMarkup(guardianParagraph, canonical).text
        : summaryMarkup.text
    ).replace(/\s*Continue reading\s*[.…]*$/i, "");

    const isTruncated = isTeaserText(body.text) ||
      (!body.text && isTeaserText(summaryMarkup.text));
    const categories = [...new Set(
      children(item)
        .filter((node) => localName(node) === "category")
        .map((node) => (attr(node, "term") || xmlContents(node)).trim())
        .filter(Boolean),
    )];

    if (
      sourceName &&
      title.toLowerCase().endsWith(" - " + sourceName.toLowerCase())
    ) {
      title = title.slice(0, -(sourceName.length + 3));
    }

    items.push({
      externalId: guidText || canonical,
      url: canonical,
      title,
      author: author?.trim().slice(0, 180) || null,
      publisher: sourceName ||
        publisherName(host) ||
        (resolved && (isWrapper(link) || isWrapper(feedUrl)) ? host : "") ||
        feedTitle ||
        host,
      domain: host,
      excerpt: cleanExcerpt(summary || body.text, title, canonical, body.text),
      // Preserve Substack free-preview and teaser HTML instead of blanking it.
      bodyHtml: body.html,
      image: imageFor(item, canonical) || body.image || summaryMarkup.image,
      categories,
      publishedAt: readDate(
        xmlContents(child(item, "published", "pubdate", "date")) ||
          xmlContents(child(item, "updated")),
        now,
      ),
      isTruncated,
    });
  }

  return {
    format: "xml",
    url: feedUrl,
    title: feedTitle || domain(feedUrl),
    siteUrl,
    items,
  };
}

interface RawJsonFeed {
  version?: unknown;
  title?: unknown;
  home_page_url?: unknown;
  items?: unknown;
}

interface RawJsonFeedItem {
  id?: unknown;
  url?: unknown;
  external_url?: unknown;
  title?: unknown;
  content_html?: unknown;
  content_text?: unknown;
  summary?: unknown;
  image?: unknown;
  banner_image?: unknown;
  date_published?: unknown;
  date_modified?: unknown;
  tags?: unknown;
  author?: { name?: unknown };
  authors?: Array<{ name?: unknown }>;
}

export function parseJsonFeed(
  raw: string,
  feedUrl: string,
  now = new Date(),
): NormalizedFeed {
  let doc: RawJsonFeed;
  try {
    doc = JSON.parse(raw) as RawJsonFeed;
  } catch {
    throw new FeedParseError("not_a_feed", "This URL did not return valid JSON.");
  }
  if (
    !doc ||
    typeof doc !== "object" ||
    typeof doc.version !== "string" ||
    !/^https:\/\/jsonfeed\.org\/version\/1(?:\.\d+)?$/i.test(doc.version)
  ) {
    throw new FeedParseError(
      "not_a_feed",
      "This JSON document is not a valid JSON Feed 1.0/1.1.",
    );
  }

  const feedTitle = typeof doc.title === "string"
    ? sanitizeMarkup(doc.title).text.slice(0, 110)
    : "";
  const siteUrl = typeof doc.home_page_url === "string"
    ? normalizeURL(doc.home_page_url, feedUrl)
    : "";
  const rawItems = Array.isArray(doc.items)
    ? (doc.items as RawJsonFeedItem[])
    : [];

  const items: NormalizedItem[] = [];
  for (const entry of rawItems.slice(0, MAX_ITEMS)) {
    if (!entry || typeof entry !== "object") continue;
    const rawUrl = typeof entry.url === "string" ? entry.url : "";
    const rawExternal = typeof entry.external_url === "string"
      ? entry.external_url
      : "";
    const canonical = normalizeURL(rawExternal || rawUrl, feedUrl) ||
      normalizeURL(rawUrl, feedUrl);
    if (!canonical) continue;

    const id = entry.id !== undefined && entry.id !== null
      ? String(entry.id).trim()
      : "";
    const host = domain(canonical);
    const htmlSource = typeof entry.content_html === "string" &&
        entry.content_html.length <= MAX_BODY_CHARS
      ? entry.content_html
      : "";
    const textSource = typeof entry.content_text === "string" &&
        entry.content_text.length <= MAX_BODY_CHARS
      ? entry.content_text
      : "";
    const body = htmlSource
      ? sanitizeMarkup(htmlSource, canonical)
      : textSource
      ? sanitizeMarkup(
        "<p>" + escapeHTML(textSource).replace(/\n\s*\n/g, "</p><p>") + "</p>",
        canonical,
      )
      : { html: "", text: "", image: "" };

    const rawSummary = typeof entry.summary === "string" ? entry.summary : "";
    const summaryMarkup = rawSummary
      ? sanitizeMarkup(rawSummary, canonical)
      : { html: "", text: "", image: "" };
    const title = (
      typeof entry.title === "string"
        ? sanitizeMarkup(entry.title).text
        : summaryMarkup.text || body.text
    ).slice(0, 400);
    if (!title) continue;

    const rawAuthor = Array.isArray(entry.authors) &&
        typeof entry.authors[0]?.name === "string"
      ? entry.authors[0].name
      : typeof entry.author?.name === "string"
      ? entry.author.name
      : null;

    const explicitImage = normalizeURL(
      typeof entry.image === "string"
        ? entry.image
        : typeof entry.banner_image === "string"
        ? entry.banner_image
        : "",
      canonical,
    );
    const categories = Array.isArray(entry.tags)
      ? [...new Set(entry.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim()))]
      : [];
    const dateValue = typeof entry.date_published === "string"
      ? entry.date_published
      : typeof entry.date_modified === "string"
      ? entry.date_modified
      : "";

    items.push({
      externalId: id || canonical,
      url: canonical,
      title,
      author: rawAuthor ? sanitizeMarkup(rawAuthor).text.slice(0, 180) || null : null,
      publisher: publisherName(host) || feedTitle || host,
      domain: host,
      excerpt: cleanExcerpt(summaryMarkup.text || body.text, title, canonical, body.text),
      bodyHtml: body.html,
      image: explicitImage || body.image || summaryMarkup.image,
      categories,
      publishedAt: readDate(dateValue, now),
      isTruncated: isTeaserText(body.text) ||
        (!body.text && isTeaserText(summaryMarkup.text)),
    });
  }

  return {
    format: "json",
    url: feedUrl,
    title: feedTitle || domain(feedUrl),
    siteUrl,
    items,
  };
}

export function parseFeedDocument(
  raw: string,
  feedUrl: string,
  now = new Date(),
): NormalizedFeed {
  const trimmed = raw.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{")) {
    return parseJsonFeed(raw, feedUrl, now);
  }
  return parseXmlFeed(raw, feedUrl, now);
}
