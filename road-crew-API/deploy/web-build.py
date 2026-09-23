#!/usr/bin/env python3
"""Renders deploy/web into a directory ready to be uploaded.

Every page is authored once per language: Turkish at the root, English under
en/. The language of a file is its directory, and that decides which header and
footer it gets, so the partials never have to branch.

Placeholders substituted everywhere:
  __DOMAIN__              the hostname the site is served under
  __API_BASE__            the API origin the invite page calls
  __CONTROLLER__          the data controller named in the legal pages
  __CONTROLLER_ADDRESS__  one sentence after it; may be empty
  __ALT_URL__             the same page in the other language (headers)

<!--INCLUDE:name--> pulls in _name.<lang>.html, or _name.html when there is no
per-language copy.
"""
import re
import shutil
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent / "web"

# Each page and its counterpart in the other language. A page missing from this
# map still builds; its language switch just points at the other homepage.
PAIRS = {
    "index.html": "en/index.html",
    "gizlilik.html": "en/privacy.html",
    "kullanim-sartlari.html": "en/terms.html",
    "destek.html": "en/support.html",
    "sss.html": "en/faq.html",
    "partner.html": "en/partner.html",
    "kulup-programi.html": "en/club-program.html",
}
ALT = dict(PAIRS)
ALT.update({v: k for k, v in PAIRS.items()})

# Files whose name on disk differs from the URL people see.
def url_of(rel: str) -> str:
    if rel == "index.html":
        return "/"
    if rel == "en/index.html":
        return "/en/"
    return "/" + rel[: -len(".html")]


def lang_of(rel: str) -> str:
    return "en" if rel.startswith("en/") else "tr"


def partial(name: str, lang: str) -> str:
    per_lang = SRC / f"_{name}.{lang}.html"
    shared = SRC / f"_{name}.html"
    path = per_lang if per_lang.exists() else shared
    if not path.exists():
        raise SystemExit(f"missing partial: _{name}.html")
    return path.read_text()


def build(out: Path, subs: dict[str, str]) -> int:
    out.mkdir(parents=True, exist_ok=True)
    count = 0

    for page in sorted(SRC.rglob("*.html")):
        rel = page.relative_to(SRC).as_posix()
        if Path(rel).name.startswith("_"):
            continue

        lang = lang_of(rel)
        html = page.read_text()
        html = re.sub(
            r"<!--INCLUDE:([a-z-]+)-->",
            lambda m: partial(m.group(1), lang),
            html,
        )

        alt = ALT.get(rel)
        page_subs = dict(subs)
        page_subs["__ALT_URL__"] = url_of(alt) if alt else ("/" if lang == "en" else "/en/")
        for key, value in page_subs.items():
            html = html.replace(key, value)

        dst = out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(html)
        count += 1

    # Text files that carry the domain but need no templating.
    for name in ("robots.txt", "sitemap.xml"):
        text = (SRC / name).read_text()
        for key, value in subs.items():
            text = text.replace(key, value)
        (out / name).write_text(text)
        count += 1

    # apply.js posts to the API, so it is templated like a page rather than
    # copied. It is the only asset that carries a placeholder.
    js = (SRC / "apply.js").read_text()
    for key, value in subs.items():
        js = js.replace(key, value)
    (out / "apply.js").write_text(js)
    count += 1

    # Assets copied as-is. og.svg ships too: it is the source of og.png and
    # costs nothing to serve. The og-*.svg invite cards do not: they are
    # templates render-og.mjs completes, and would render without the mark.
    for name in (
        "style.css", "lang.js", "mark.svg", "og.svg", "og.png",
        "og-join.png", "og-club.png", "og-join-en.png", "og-club-en.png",
        "og-partner.png", "og-partner-en.png",
        "og-program.png", "og-program-en.png",
        "icon-180.png",
    ):
        shutil.copy2(SRC / name, out / name)
        count += 1

    return count


def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit("usage: web-build.py <out-dir> <domain> [api-base] [controller] [address]")
    out = Path(sys.argv[1])
    subs = {
        "__DOMAIN__": sys.argv[2],
        "__API_BASE__": sys.argv[3] if len(sys.argv) > 3 else "",
        "__CONTROLLER__": sys.argv[4] if len(sys.argv) > 4 else "Rider OS",
        "__CONTROLLER_ADDRESS__": sys.argv[5] if len(sys.argv) > 5 else "",
    }
    print(f"==> built {build(out, subs)} files for {subs['__DOMAIN__']}")


if __name__ == "__main__":
    main()
