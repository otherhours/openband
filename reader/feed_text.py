"""Keep readable text supplied inline by a publisher's RSS or Atom feed."""
import re
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

ATOM_CONTENT = "{http://www.w3.org/2005/Atom}content"
RSS_CONTENT = "{http://purl.org/rss/1.0/modules/content/}encoded"
MAX_CHARACTERS = 180_000
SKIP = {"aside", "audio", "button", "figure", "figcaption", "footer", "form", "header",
        "iframe", "nav", "noscript", "picture", "script", "style", "svg", "video"}
BLOCK = {"article", "blockquote", "br", "div", "h1", "h2", "h3", "h4",
         "li", "p", "section", "ul", "ol"}
PROMO = re.compile(
    r"^(?:read (?:more|the (?:full |original )?(?:story|article))|continue reading|"
    r"sign up|subscribe|click here|advertisement|\(?image credit[: ]|source$)\b"
    r"|^the post\b.*\bappeared first on\b", re.I)


class _ParagraphParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.pieces = []
        self.paragraphs = []
        self.skipped = []
        self.length = 0

    def flush(self):
        text = " ".join("".join(self.pieces).split())
        self.pieces = []
        if not text or PROMO.search(text) or self.length >= MAX_CHARACTERS:
            return
        remaining = MAX_CHARACTERS - self.length
        if len(text) > remaining:
            # End between paragraphs when little space remains. Mark a long
            # block visibly if only its opening fits.
            if self.paragraphs and remaining < 300:
                self.length = MAX_CHARACTERS
                return
            text = text[:remaining - 1].rsplit(" ", 1)[0] + "…"
        self.paragraphs.append(text)
        self.length += len(text)

    def handle_starttag(self, tag, attrs):
        tag = tag.rsplit(":", 1)[-1]
        if tag in SKIP:
            self.skipped.append(tag)
        elif tag in BLOCK and not self.skipped:
            self.flush()

    def handle_endtag(self, tag):
        tag = tag.rsplit(":", 1)[-1]
        if self.skipped:
            if tag == self.skipped[-1]:
                self.skipped.pop()
        elif tag in BLOCK:
            self.flush()

    def handle_data(self, data):
        if not self.skipped and self.length < MAX_CHARACTERS:
            self.pieces.append(data)


def _parse_content(content, parser):
    if content is None or content.get("src"):
        return
    default = "text" if content.tag == ATOM_CONTENT else "html"
    kind = content.get("type", default).lower()
    if kind not in {"text", "text/plain", "html", "text/html", "xhtml", "application/xhtml+xml"}:
        return
    if len(content):
        raw = "".join(ET.tostring(child, encoding="unicode") for child in content)
    else:
        raw = content.text or ""
    # Bound parsing work too; advertisements and embeds can dwarf the text.
    raw = raw[:256_000]
    if kind in {"text", "text/plain"}:
        for paragraph in re.split(r"\n\s*\n", raw):
            parser.handle_data(paragraph)
            parser.flush()
    else:
        try:
            parser.feed(raw)
            parser.close()
        except (ValueError, AssertionError):
            return
        parser.flush()


def publisher_paragraphs(node, summary):
    parser = _ParagraphParser()
    content = next((child for child in node if child.tag in {RSS_CONTENT, ATOM_CONTENT}), None)
    _parse_content(content, parser)
    paragraphs = parser.paragraphs
    text = " ".join(paragraphs)
    # Some publishers repeat the description in the content field, with extras
    # such as a tracking image. The existing excerpt handles those editions.
    return paragraphs if len(text) > len(summary) and len(text) >= 80 else []


def web_url(value, base=""):
    try:
        url = urljoin(base, value.strip())
        parsed = urlsplit(url)
        if parsed.scheme in {"https", "http"} and parsed.hostname and not parsed.username and not parsed.password:
            return url
    except ValueError:
        pass
    return ""


class _IssueParser(_ParagraphParser):
    def __init__(self, url):
        super().__init__()
        self.url = url
        self.links = {}
        self.href = ""
        self.label = []

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag.rsplit(":", 1)[-1] == "a" and not self.skipped:
            href = dict(attrs).get("href") or ""
            self.href = web_url(href, self.url) if href and not href.startswith("#") else ""
            self.label = []

    def handle_data(self, data):
        super().handle_data(data)
        if self.href and not self.skipped:
            self.label.append(data)

    def handle_endtag(self, tag):
        if tag.rsplit(":", 1)[-1] == "a":
            label = " ".join("".join(self.label).split())
            if label and self.href and self.href != self.url and len(self.links) < 40:
                self.links.setdefault(self.href, label[:160])
            self.href = ""
        super().handle_endtag(tag)


def newsletter_body(node, url):
    """Keep readable copy and the destinations behind a link roundup."""
    for tags in ({RSS_CONTENT, ATOM_CONTENT}, {"description", "{http://www.w3.org/2005/Atom}summary"}):
        parser = _IssueParser(url)
        content = next((child for child in node if child.tag in tags), None)
        _parse_content(content, parser)
        if parser.paragraphs or parser.links:
            return parser.paragraphs, [{"url": href, "label": label} for href, label in parser.links.items()]
    return [], []
