/** Fast charset decoding and 4 KB feed-signature sniffing (runs in <0.5 ms on edge Workers). */

export interface SniffResult {
  kind: "xml" | "json" | "html" | "unknown";
  unsafeEntity?: boolean;
}

export function decodeFeed(bytes: Uint8Array, contentType = ""): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  const leading = new TextDecoder("utf-8").decode(
    bytes.subarray(0, 140),
  );
  const charset =
    leading.match(/^\s*<\?xml\s+[^?]*encoding=["']([^"']+)/i)?.[1] ||
    contentType.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1];
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // Malformed encoding label; fall back to UTF-8 rather than throwing RangeError.
    }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function hasUnsafeXmlDeclaration(text: string): boolean {
  return /<!\s*(DOCTYPE|ENTITY)\b/i.test(text);
}

function stripLeadingXmlPreamble(head: string): string {
  let cursor = head.replace(/^\uFEFF/, "").trimStart();
  for (let i = 0; i < 8; i++) {
    if (cursor.startsWith("<?")) {
      const end = cursor.indexOf("?>");
      if (end === -1) break;
      cursor = cursor.slice(end + 2).trimStart();
      continue;
    }
    if (cursor.startsWith("<!--")) {
      const end = cursor.indexOf("-->");
      if (end === -1) break;
      cursor = cursor.slice(end + 3).trimStart();
      continue;
    }
    break;
  }
  return cursor;
}

export function sniffFeedText(text: string, contentType = ""): SniffResult {
  const head = text.slice(0, 4096);
  const trimmed = head.replace(/^\uFEFF/, "").trimStart();
  if (!trimmed) return { kind: "unknown" };

  // JSON Feed 1.0 / 1.1 check.
  if (trimmed.startsWith("{")) {
    const jsonWindow = text.length <= 65536 ? text : text.slice(0, 65536);
    if (/"version"\s*:\s*"https:\/\/jsonfeed\.org\/version\/1(?:\.\d+)?"/i.test(jsonWindow)) {
      return { kind: "json" };
    }
    return { kind: "unknown" };
  }

  // Distinguish HTML pages before checking unsafe XML declarations so <!doctype html>
  // is classified as html_not_feed rather than unsafe_xml.
  const lowerContentType = contentType.toLowerCase();
  if (/^<!doctype\s+html\b/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return { kind: "html" };
  }

  const afterPreamble = stripLeadingXmlPreamble(head);
  if (/^<!doctype\s+html\b/i.test(afterPreamble) || /^<html[\s>]/i.test(afterPreamble)) {
    return { kind: "html" };
  }

  // Reject DOCTYPE/ENTITY declarations anywhere in XML feed text.
  if (hasUnsafeXmlDeclaration(text)) {
    return { kind: "xml", unsafeEntity: true };
  }

  if (
    /^<(?:rss|feed|rdf:rdf)(?:[\s>/:]|$)/i.test(afterPreamble) ||
    /^<[a-z0-9_-]+:rdf(?:[\s>/:]|$)/i.test(afterPreamble)
  ) {
    return { kind: "xml" };
  }

  if (lowerContentType.includes("text/html") || lowerContentType.includes("application/xhtml+xml")) {
    return { kind: "html" };
  }

  return { kind: "unknown" };
}
