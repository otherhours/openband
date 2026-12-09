"""Export a built Openband site as one HTML edition that also opens from disk.

    python3 export_standalone.py
    python3 export_standalone.py --site docs --output /tmp/Openband.html

Uses the indicated site's existing edition, without fetching news or videos.
"""
import argparse
import base64
import html
import json
import mimetypes
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import unquote, urlsplit


DOCS = Path(__file__).resolve().parent / "docs"
EDITION = "Openband-Groundish.html"
# A quoted attribute can contain a '>' (e.g. an SVG favicon).
ATTRIBUTES = r"""(?:[^>"']|"[^"]*"|'[^']*')*"""
TAG = re.compile(
    rf"<(?P<tag>link|img|script)\b(?P<attrs>{ATTRIBUTES})>", re.I
)
CSS_URL = re.compile(r"""url\(\s*(?P<q>["']?)(?P<url>[^)"']+?)(?P=q)\s*\)""", re.I)


def local_file(site, base, url):
    """Resolve an asset, leaving remote and embedded resources alone."""
    ref = urlsplit(url.strip())
    if ref.scheme or ref.netloc or not ref.path:
        return None
    name = unquote(ref.path)
    asset = (site / name.lstrip("/") if name.startswith("/") else base / name).resolve()
    if not asset.is_relative_to(site):
        raise ValueError(f"Resource outside the site directory: {url}")
    return asset


def data_url(path):
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def script_json(value):
    # The HTML parser recognizes </script> even inside a JavaScript string.
    return (json.dumps(value, separators=(",", ":"), ensure_ascii=True)
            .replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026"))


def inline_stylesheet(site, sheet):
    def replace_url(match):
        url = match["url"].strip()
        asset = local_file(site, sheet.parent, url)
        if asset is None:
            return match[0]
        fragment = urlsplit(url).fragment
        value = data_url(asset) + ("#" + fragment if fragment else "")
        return f'url("{value}")'

    return CSS_URL.sub(replace_url, sheet.read_text(encoding="utf-8"))


def inline_tag(site, match):
    tag = match["tag"].lower()
    attribute = "href" if tag == "link" else "src"
    ref = re.search(rf"""\s{attribute}\s*=\s*(["'])(.*?)\1""",
                    match["attrs"], re.I | re.S)
    if not ref:
        return match[0]
    path = local_file(site, site, html.unescape(ref[2]))
    if path is None:
        return match[0]
    if tag == "script":
        # The original closing </script> is still in the template.
        source = re.sub(r"</script", r"<\\/script",
                        path.read_text(encoding="utf-8"), flags=re.I)
        return "<script>\n" + source + "\n"
    if tag == "link" and path.suffix == ".css":
        return "<style>\n" + inline_stylesheet(site, path) + "\n</style>"
    return match[0].replace(ref[0], f' {attribute}="{data_url(path)}"', 1)


def export(site, output):
    site, output = Path(site).resolve(), Path(output).resolve()
    bundle = json.loads((site / "data/bundle.json").read_text(encoding="utf-8"))
    watch = json.loads((site / "watch.json").read_text(encoding="utf-8"))
    for video in watch["videos"]:
        thumbnail = local_file(site, site, video.get("thumbnail") or "")
        if thumbnail is not None:
            video["thumbnail"] = data_url(thumbnail)

    snapshots = ("<script>\nwindow.OpenbandSnapshot=" + script_json(bundle)
                 + ";\nwindow.OpenbandWatchSnapshot=" + script_json(watch) + ";\n</script>")
    license_paths = [site / "LICENSE", *sorted(site.rglob("*LICENSE*.txt"))]
    licenses = "\n\n".join(p.read_text(encoding="utf-8") for p in license_paths)
    notice = '<template id="openband-license"><pre>' + html.escape(licenses) + '</pre></template>'

    template = (site / "index.html").read_text(encoding="utf-8")
    template = template.replace("</body>", notice + "\n</body>", 1)
    # Preserve the early UTF-8 declaration for browsers opening the file from disk.
    template = re.sub(r"<script\b", lambda m: snapshots + "\n" + m[0],
                      template, count=1, flags=re.I)
    document = TAG.sub(lambda match: inline_tag(site, match), template)
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=output.parent, delete=False) as temp:
        temp.write(document)
    packed = Path(temp.name)
    packed.chmod((site / "index.html").stat().st_mode & 0o777)
    packed.replace(output)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--site", type=Path, default=DOCS, help="directory with a built edition")
    parser.add_argument("--output", type=Path, help=f"output HTML (default: site/{EDITION})")
    args = parser.parse_args()
    print(export(args.site, args.output or args.site / EDITION))


if __name__ == "__main__":
    main()
