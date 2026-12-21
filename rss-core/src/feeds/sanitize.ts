/** Portable HTML sanitization and excerpt cleanup ported from openband's feeds.ts. */
import { Parser as HTMLParser } from "htmlparser2";
import { normalizeURL } from "./url.ts";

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

export function escapeHTML(value: string): string {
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

  const parser = new HTMLParser(
    {
      onopentag(tag, attrs) {
        if (DROP.has(tag)) drop.push(tag);
        if (drop.length || !TAGS.has(tag)) return;
        let attributes = "";
        if (tag === "a") {
          const href = normalizeURL(attrs.href ?? "", base);
          if (href) {
            attributes =
              ` href="${escapeHTML(href)}" target="_blank" rel="noopener noreferrer"`;
          }
        }
        if (tag === "img") {
          const src = normalizeURL(attrs.src ?? "", base);
          const tinyWidth = /^\d{1,5}$/.test(attrs.width ?? "") &&
            Number(attrs.width) < 120;
          const tinyHeight = /^\d{1,5}$/.test(attrs.height ?? "") &&
            Number(attrs.height) < 120;
          if (!src || tinyWidth || tinyHeight) return;
          image ||= src;
          attributes =
            ` src="${escapeHTML(src)}" alt="${escapeHTML(attrs.alt ?? "")}" loading="lazy" referrerpolicy="no-referrer"`;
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
    },
    { decodeEntities: true },
  );

  parser.end(input);
  while (open.length) output.push(`</${open.pop()}>`);

  return {
    html: output.join(""),
    text: words.join("").replace(/\s+/g, " ").trim(),
    image,
  };
}

export function shorten(value: string): string {
  if (value.length <= 335) return value;
  const clipped = value.slice(0, 334);
  const end = clipped.lastIndexOf(" ");
  return (end > 230 ? clipped.slice(0, end) : clipped).replace(/[ ,;:]+$/, "") +
    "…";
}

export function cleanExcerpt(
  value: string,
  title: string,
  url: string,
  body = "",
): string {
  let text = value.trim();
  if (
    /\blive(?:\s+(?:news|updates|blog))?\s*$/i.test(title) &&
    /(?:[–—|]| - )\s*[^–—|]*\blive/i.test(title)
  ) {
    const subject = title.split(/\s+[–—|-]\s+/)[0].toLowerCase();
    const subjectWords = new Set(subject.match(/[a-z]{4,}/g) ?? []);
    for (
      const word of [
        "says",
        "after",
        "with",
        "will",
        "from",
        "over",
        "that",
        "this",
        "have",
        "before",
      ]
    ) {
      subjectWords.delete(word);
    }
    const sections = text.split(
      /\b(Sign up for|Hello and welcome|Elsewhere|Meanwhile|Continue reading)\b/i,
      2,
    );
    const entry = sections[0].split(/(?<=[.!?])\s+/)[0].trim();
    const matches = new Set(
      (entry.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((word) =>
        subjectWords.has(word)
      ),
    );
    if (
      matches.size < 2 ||
      (!/[.!?]$/.test(entry) &&
        !/^(elsewhere|meanwhile)$/i.test(sections[1] ?? "")) ||
      /…$|[’”]\s+[A-Z]/.test(entry)
    ) {
      return "";
    }
    text = entry;
  }
  if (
    /^https?:\/\/(?:apod\.)?nasa\.gov\/apod\//i.test(url) ||
    /^APOD:/i.test(title)
  ) {
    const explanationPattern =
      /\bExplanation:\s*(.+?)(?=\s+(?:Tomorrow.s picture|Authors? & Editors?):|$)/i;
    const plainBody = body.includes("<")
      ? sanitizeMarkup(body, url).text
      : body;
    const explanation = text.match(explanationPattern) ||
      plainBody.match(explanationPattern);
    if (explanation) {
      const sentences = explanation[1].trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
      text = sentences.find((sentence) =>
        sentence.length >= 45 &&
        /\.$/.test(sentence) &&
        !/^(That is what|Technically, this means)/i.test(sentence)
      ) ??
        sentences.find((sentence) => !sentence.endsWith("?")) ??
        "";
    } else if (
      /APOD Science APOD|Today.s APOD Archive|Discover the cosmos!/i.test(text)
    ) {
      return "";
    }
  }
  if (title && text.toLowerCase().startsWith(title.toLowerCase())) {
    const tail = text.slice(title.length);
    if (!tail || /^[\s.:–—-]/.test(tail)) {
      text = tail.replace(/^[\s.:–—-]+/, "");
    }
  }
  const sentences = text.split(/(?<=[.!?])\s+/, 2);
  if (sentences.length > 1) {
    const words = (sentence: string) =>
      new Set(sentence.toLowerCase().match(/[a-z0-9]{4,}/g));
    const first = words(sentences[0]);
    const second = words(sentences[1]);
    const shared = [...first].filter((word) => second.has(word)).length;
    if (shared >= 5 && shared / Math.max(first.size, second.size) >= 0.75) {
      text = sentences[0].trim();
    }
  }
  return shorten(text);
}
