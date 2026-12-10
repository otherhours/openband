import { DomUtils, parseDocument } from "npm:htmlparser2@12.0.0";
import { hasChildren, isTag, isText } from "npm:domhandler@6.0.1";
import {
  isArchiveHost,
  sameArchiveTarget,
  snapshotAddress,
} from "./archives.ts";
import { normalizeURL, publicFetch, sanitizeMarkup } from "./feeds.ts";

type Document = ReturnType<typeof parseDocument>;
type Node = Document["children"][number];
type Tag = Extract<Node, { attribs: Record<string, string> }>;
type ReadSource = "publisher" | "archive";

const PAGE_LIMIT = 1_500_000;
const NODE_LIMIT = 30_000;
const TREE_DEPTH = 100;
const CANDIDATE_LIMIT = 40;
const KNOWN_CONTENT =
  /(?:^|\s)(?:article[-_]+(?:body|content|text)|story[-_]+(?:body|content)|entry[-_]+content|post[-_]+(?:content|body)|body[-_]+content|richtextstorybody|caas-body|articlebody)(?:\s|$)/i;
const HIDDEN_CLASS =
  /(?:^|\s)(?:hidden|is-hidden|hidden-content|sr-only|visually-hidden|screen-reader-text|d-none)(?:\s|$)/i;
const CHROME_CLASS =
  /(?:^|\s)(?:wm-ipp(?:-base|-print)?|archive-toolbar|article-tags|article-share|social-share|related-(?:posts|articles|stories)|recommendations|newsletter-(?:signup|form)|(?:cookie|consent)-(?:banner|notice|modal)|advertisement|ad-slot|ad-container|sponsored-widget|read-more-inline|slider-title|slide-image-container|stph_caption)(?:\s|$)/i;
const GATE_CLASS =
  /(?:^|[\s_-])(?:paywall|regwall|subscriber-only|subscription-wall|registration-wall|locked-content|article-gate|metered-content|challenge-form)(?:$|[\s_-])/i;
// Scan fixed phrases once. A continuation counts only within 70 characters
// of an access request on the same line.
const GATE_MARKERS =
  /\b(?<request>subscribe|sign in|log in|register|become a member)\b|\b(?<continuation>continue reading|keep reading|read (?:the rest|this article|the full article))\b|\b(?<notice>subscribers only|subscription required|reached your (?:free )?(?:article|reading) limit|verify (?:that )?you are (?:a )?human|enable JavaScript and cookies to continue)\b|[\r\n\u2028\u2029]/gi;

function hasGateText(text: string): boolean {
  let lastRequestEnd = -Infinity;
  for (const match of text.matchAll(GATE_MARKERS)) {
    const { request, continuation, notice } = match.groups!;
    if (notice) return true;
    if (request) lastRequestEnd = match.index + request.length;
    else if (continuation) {
      if (match.index - lastRequestEnd <= 70) return true;
    } else lastRequestEnd = -Infinity; // Line break.
  }
  return false;
}
const BLOCKED_TITLE =
  /^(?:just a moment|access denied|request blocked|forbidden|attention required|captcha|robot or human|(?:sign|log) in(?: to continue)?|subscription required)\b/i;
const CHROME_TAGS = new Set([
  "head",
  "script",
  "style",
  "template",
  "noscript",
  "iframe",
  "svg",
  "canvas",
  "object",
  "video",
  "audio",
  "aside",
  "footer",
  "nav",
  "header",
  "form",
  "button",
  "dialog",
]);

export function feedPreview(html: string, canonical: string): boolean {
  if (!html || !/read|continu/i.test(html)) return false;
  const links = DomUtils.getElementsByTagName(
    "a",
    parseDocument(html).children,
  );
  return links.slice(-5).some((link) => {
    const label = DomUtils.textContent(link).trim();
    if (
      !/^(?:read (?:the )?(?:full (?:article|story|review)|more|the rest)|continue reading)[\s…».→]*$/i
        .test(label)
    ) return false;
    try {
      const target = new URL(link.attribs.href, canonical);
      const source = new URL(canonical);
      return source.origin === target.origin &&
        source.pathname.replace(/\/$/, "") ===
          target.pathname.replace(/\/$/, "");
    } catch {
      return false;
    }
  });
}

function visible(element: Tag): boolean {
  const { attribs } = element;
  return !("hidden" in attribs) && !("inert" in attribs) &&
    attribs["aria-hidden"]?.toLowerCase() !== "true" &&
    attribs["data-hidden"]?.toLowerCase() !== "true" &&
    !HIDDEN_CLASS.test(attribs.class ?? "") &&
    !/(?:^|;)\s*(?:display\s*:\s*none|(?:visibility|content-visibility)\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?=\s*(?:!important|;|$))|filter\s*:\s*blur\()/i
      .test(attribs.style ?? "");
}

function flags(element: Tag): string {
  return `${element.attribs.id ?? ""} ${element.attribs.class ?? ""}`;
}

function candidatePriority(tag: Tag): number {
  if (
    tag.attribs.itemprop?.toLowerCase().split(/\s+/).includes("articlebody")
  ) {
    return 4;
  }
  if (KNOWN_CONTENT.test(flags(tag))) return 3;
  if (tag.name === "article") return 2;
  return tag.name === "main" || tag.attribs.role === "main" ? 1 : 0;
}

function inspect(
  document: Document,
  source: ReadSource,
): { originals: string[]; gated: boolean } {
  const originals = new Set<string>();
  const stack: Array<{ node: Node; depth: number; visible: boolean }> = [
    { node: document, depth: 0, visible: true },
  ];
  let count = 0;
  while (stack.length) {
    const { node, depth, visible: parentVisible } = stack.pop()!;
    if (++count > NODE_LIMIT || depth > TREE_DEPTH) {
      return { originals: [], gated: true };
    }
    let onScreen = parentVisible;
    if (isTag(node)) {
      const { attribs, name } = node;
      onScreen = parentVisible && visible(node);
      // Archive replays can retain access metadata from the original site.
      // That metadata is never used to get article text.
      const accessible =
        attribs.itemprop?.toLowerCase() === "isaccessibleforfree";
      const restricted = /^(?:false|0|no)$/i.test(
        attribs.content ?? attribs.value ?? "",
      );
      const publisherRestriction = source === "publisher" && (
        (accessible && restricted) ||
        (name === "script" &&
          attribs.type?.toLowerCase() === "application/ld+json" &&
          /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(
            DomUtils.textContent(node),
          ))
      );
      if (
        publisherRestriction ||
        (name === "title" &&
          BLOCKED_TITLE.test(DomUtils.textContent(node).trim())) ||
        (onScreen && GATE_CLASS.test(flags(node))) ||
        (onScreen &&
          /^(?:true|1|required)$/i.test(attribs["data-paywall"] ?? ""))
      ) {
        return { originals: [], gated: true };
      }
      if (
        name === "link" &&
        attribs.rel?.toLowerCase().split(/\s+/).includes("canonical")
      ) {
        originals.add(attribs.href ?? "");
      }
      if (name === "meta" && attribs.property?.toLowerCase() === "og:url") {
        originals.add(attribs.content ?? "");
      }
    }
    if (isText(node) && onScreen && hasGateText(node.data)) {
      return { originals: [], gated: true };
    }
    if (
      hasChildren(node) &&
      !(isTag(node) && nameIsOpaque(node))
    ) {
      for (const child of node.children) {
        stack.push({ node: child, depth: depth + 1, visible: onScreen });
      }
    }
  }
  return { originals: [...originals].filter(Boolean), gated: false };
}

function nameIsOpaque(element: Tag): boolean {
  return element.name === "script" || element.name === "style" ||
    element.name === "template" || element.name === "noscript";
}

function articleContainer(
  document: Document,
  allowProseFallback: boolean,
): Tag | null {
  const candidates: Array<{ tag: Tag; priority: number }> = [];
  const stack: Node[] = [document];
  while (stack.length) {
    const node = stack.pop()!;
    if (isTag(node)) {
      const priority = candidatePriority(node);
      if (priority > 0) candidates.push({ tag: node, priority });
    }
    if (hasChildren(node)) {
      node.children = node.children.filter((child) =>
        !isTag(child) ||
        (visible(child) && !CHROME_TAGS.has(child.name) &&
          !CHROME_CLASS.test(flags(child)) &&
          !/^(?:navigation|banner|complementary|contentinfo)$/i.test(
            child.attribs.role ?? "",
          ))
      );
      for (let index = node.children.length - 1; index >= 0; index--) {
        stack.push(node.children[index]);
      }
    }
  }

  candidates.sort((first, second) => second.priority - first.priority);
  let best: { tag: Tag; priority: number; length: number } | undefined;
  for (const { tag, priority } of candidates.slice(0, CANDIDATE_LIMIT)) {
    if (best && priority < best.priority) break;
    const links = (element: Tag) => element.name === "a";
    let count = 0;
    let length = 0;
    for (
      const paragraph of DomUtils.findAll(
        (element) => element.name === "p",
        tag.children,
      )
    ) {
      const text = DomUtils.textContent(paragraph).trim().replace(/\s+/g, " ");
      // Navigation and related-article lists can have long individual links.
      const linked = DomUtils.findAll(links, paragraph.children).reduce(
        (sum, element) => sum + DomUtils.textContent(element).trim().length,
        0,
      );
      if (text.length >= 55 && linked < text.length * 0.65) {
        count++;
        length += text.length;
      }
    }
    if ((count >= 2 && length >= 220) || (count === 1 && length >= 340)) {
      if (!best || length > best.length) best = { tag, priority, length };
    }
  }
  if (best) return best.tag;
  if (!allowProseFallback) return null;
  // Some replays flatten every paragraph into a div. Look for siblings
  // under one parent, so navigation scattered across a page cannot qualify.
  const groups = new Map<Tag, { count: number; length: number }>();
  for (
    const block of DomUtils.findAll(
      (el) => el.name === "div" || el.name === "p",
      document.children,
    )
  ) {
    const parent = block.parent;
    if (!parent || !isTag(parent) || ["body", "html"].includes(parent.name)) {
      continue;
    }
    if (
      block.children.some((child) =>
        isTag(child) &&
        ["div", "p", "ul", "article", "section"].includes(child.name)
      )
    ) continue;
    const text = DomUtils.textContent(block).trim();
    if (text.length < 65 || !/[.!?”’]$/.test(text)) continue;
    const linked = DomUtils.findAll((el) => el.name === "a", block.children)
      .reduce((total, a) => total + DomUtils.textContent(a).length, 0);
    if (linked > text.length / 2) continue;
    const score = groups.get(parent) ?? { count: 0, length: 0 };
    score.count++;
    score.length += text.length;
    groups.set(parent, score);
  }
  return [...groups].filter(([, { count, length }]) =>
    count >= 3 && length >= 450
  )
    .sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
}

function headlineMatches(document: Document, expected: string): boolean {
  const terms = (s: string) =>
    new Set(
      s.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu)
        ?.filter((word) =>
          word.length > 2 &&
          !["the", "and", "for", "with", "from"].includes(word)
        ),
    );
  const wanted = terms(expected);
  const headings = DomUtils.findAll(
    (el) =>
      el.name === "title" || el.name === "h1" ||
      (el.name === "meta" && el.attribs.property === "og:title"),
    document.children,
  );
  return headings.some((el) => {
    const seen = terms(el.attribs.content || DomUtils.textContent(el));
    const shared = [...wanted].filter((word) => seen.has(word)).length;
    return shared >= Math.min(2, wanted.size) &&
      shared >= Math.ceil(wanted.size * 0.5) && shared > 0;
  });
}

function htmlText(bytes: Uint8Array, contentType: string): string {
  const charset = /;\s*charset\s*=\s*["']?([\w.-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** Read visible content with the same public-only transport used for feeds. */
async function loadArticle(
  url: string,
  source: ReadSource,
  publisherUrl: string | undefined,
  fetcher: typeof publicFetch,
  expectedTitle?: string,
): Promise<{ tag: Tag; base: string } | null> {
  try {
    const archive = source === "archive" ? snapshotAddress(url) : null;
    if (source === "archive" && !archive) return null;
    const allowURL = (candidate: URL) => {
      if (!archive) return !isArchiveHost(candidate.hostname);
      const capture = snapshotAddress(candidate.href);
      return !!capture && capture.hosts === archive.hosts &&
        (!capture.original || !publisherUrl ||
          sameArchiveTarget(capture.original, publisherUrl));
    };
    if (!allowURL(new URL(url))) return null;
    const response = await fetcher(url, {
      timeoutMs: 8_000,
      limit: PAGE_LIMIT,
      headers: { accept: "text/html,application/xhtml+xml;q=0.9" },
      allowedHosts: archive?.hosts,
      allowURL,
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (
      response.status !== 200 ||
      response.headers.get("cf-mitigated") === "challenge" ||
      response.body.byteLength > PAGE_LIMIT ||
      !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType) ||
      !allowURL(new URL(response.url))
    ) {
      return null;
    }
    const document = parseDocument(htmlText(response.body, contentType));
    const { originals, gated } = inspect(document, source);
    if (gated || (expectedTitle && !headlineMatches(document, expectedTitle))) {
      return null;
    }
    let base = response.url;
    if (archive && publisherUrl) {
      const capturedOriginal = snapshotAddress(response.url)?.original;
      const proved = capturedOriginal
        ? sameArchiveTarget(capturedOriginal, publisherUrl)
        : originals.some((original) =>
          sameArchiveTarget(original, publisherUrl)
        );
      if (
        expectedTitle && !proved &&
        originals.some((original) =>
          normalizeURL(original) && !isArchiveHost(new URL(original).hostname)
        )
      ) return null;
      if (proved) base = normalizeURL(publisherUrl) || base;
    }
    const tag = articleContainer(document, Boolean(expectedTitle));
    return tag ? { tag, base } : null;
  } catch {
    // The caller can still offer the feed excerpt and source links.
    return null;
  }
}

export async function readPublicArticle(
  url: string,
  source: ReadSource,
  publisherUrl?: string,
  fetcher: typeof publicFetch = publicFetch,
): Promise<string | null> {
  const page = await loadArticle(url, source, publisherUrl, fetcher);
  if (!page) return null;
  const article = sanitizeMarkup(DomUtils.getInnerHTML(page.tag), page.base);
  return article.text.length >= 220 && !hasGateText(article.text)
    ? article.html
    : null;
}

/** Preserve paragraph order and inline spacing, without serializing linked assets into editions. */
export async function readArticleParagraphs(
  url: string,
  source: ReadSource,
  publisherUrl: string,
  title: string,
  fetcher: typeof publicFetch = publicFetch,
): Promise<string[] | null> {
  const page = await loadArticle(url, source, publisherUrl, fetcher, title);
  if (!page) return null;
  const paragraphs: string[] = [];
  let line = "";
  function flush() {
    const text = line.replace(/\s+/g, " ").trim();
    if (
      text && text !== title &&
      !/^(?:advertisement|related stories)[. …»]*$/i
        .test(text)
    ) paragraphs.push(text);
    line = "";
  }
  function visit(node: Node) {
    if (isText(node)) {
      line += node.data;
      return;
    }
    if (
      !isTag(node) || ["h1", "figure", "figcaption", "img"].includes(node.name)
    ) return;
    const block = [
      "p",
      "div",
      "section",
      "blockquote",
      "li",
      "br",
      "h2",
      "h3",
      "h4",
      "pre",
      "tr",
    ].includes(node.name);
    if (block) flush();
    for (const child of node.children) visit(child);
    if (block) flush();
  }
  for (const child of page.tag.children) visit(child);
  flush();
  const text = paragraphs.join(" ");
  if (
    text.length < 220 || text.length > 180_000 || hasGateText(text) ||
    /^(?:read more|continue reading|read (?:the )?full (?:article|story))\b/i
      .test(paragraphs.at(-1) ?? "") ||
    /(?:…|\.{3}|continue reading|read the full (?:story|article))[.!?'"”’ ]*$/i
      .test(text)
  ) return null;
  return paragraphs;
}
