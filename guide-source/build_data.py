"""
Turns every guide-source/*.html into the data the site uses:

  prompts/<name>.json   the copy boxes of the guide (for the "Copy prompts" button)
  kb/<name>.txt         the guide as plain text (what the "Ask AI" chat reads)
  kb/index.json         the section headings of every guide (the chat's table of contents)

Run on its own:   python guide-source/build_data.py
It also runs automatically at the end of  python guide-source/build.py
"""
import html
import json
import re
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PROMPTS = ROOT / "prompts"
KB = ROOT / "kb"

PROMPT_RE = re.compile(
    r'<div class="prompt">\s*<div class="prompt-label">\s*<span>(.*?)</span>\s*<span>(.*?)</span>\s*</div>\s*<pre>(.*?)</pre>',
    re.S,
)
FILL_RE = re.compile(r'<span class="fill">(.*?)</span>', re.S)
TAG_RE = re.compile(r"<[^>]+>")


def plain(fragment: str) -> str:
    return html.unescape(TAG_RE.sub("", fragment))


def prompt_parts(pre: str) -> list:
    """Splits a copy box into normal text ("t") and the blanks the reader fills in ("f")."""
    parts, pos = [], 0
    for m in FILL_RE.finditer(pre):
        if m.start() > pos:
            parts.append({"t": plain(pre[pos:m.start()])})
        parts.append({"f": plain(m.group(1))})
        pos = m.end()
    if pos < len(pre):
        parts.append({"t": plain(pre[pos:])})
    # trim blank lines at both ends
    if parts and "t" in parts[0]:
        parts[0]["t"] = parts[0]["t"].lstrip("\n")
    if parts and "t" in parts[-1]:
        parts[-1]["t"] = parts[-1]["t"].rstrip()
    return [p for p in parts if p.get("t") or p.get("f")]


def extract_prompts(source: str) -> list:
    out = []
    for kind, title, pre in PROMPT_RE.findall(source):
        parts = prompt_parts(pre)
        if parts:
            out.append({"kind": plain(kind).strip(), "title": plain(title).strip(), "parts": parts})
    return out


class TextExtractor(HTMLParser):
    """A small HTML-to-text converter that keeps headings, lists, tables and copy boxes readable."""

    BLOCKS = {"p", "div", "section", "ol", "ul", "table", "pre", "h1", "h2", "h3", "small", "br"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.skip = 0
        self.in_pre = False
        self.headings = []
        self._heading = None

    def handle_starttag(self, tag, attrs):
        if tag in ("head", "style", "script"):
            self.skip += 1
            return
        if self.skip:
            return
        if tag in ("h1", "h2", "h3"):
            self.out.append("\n\n" + {"h1": "# ", "h2": "## ", "h3": "### "}[tag])
            self._heading = (tag, [])
        elif tag == "li":
            self.out.append("\n- ")
        elif tag == "tr":
            self.out.append("\n")
        elif tag in ("td", "th"):
            self.out.append(" | ")
        elif tag == "pre":
            self.in_pre = True
            self.out.append("\n```\n")
        elif tag == "br":
            self.out.append("\n")
        elif tag in self.BLOCKS:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in ("head", "style", "script"):
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        if tag in ("h1", "h2", "h3") and self._heading:
            text = " ".join("".join(self._heading[1]).split())
            if self._heading[0] in ("h2", "h3") and text:
                self.headings.append(text)
            self._heading = None
            self.out.append("\n")
        elif tag == "pre":
            self.in_pre = False
            self.out.append("\n```\n")
        elif tag in self.BLOCKS:
            self.out.append("\n")
        elif tag in ("span", "strong") and not self.in_pre and self._heading is None:
            self.out.append(" ")  # keeps "Level" and "Beginner" from running together

    def handle_data(self, data):
        if self.skip:
            return
        if self._heading:
            self._heading[1].append(data)
        self.out.append(data if self.in_pre else re.sub(r"\s+", " ", data))


def extract_text(source: str):
    parser = TextExtractor()
    parser.feed(source)
    text = "".join(parser.out)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n[ \t]+(?=\S)", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    skip = {"What's inside", "Fixes", "Your checklist", "Mini glossary", "What this guide will help you do"}
    headings = [h for h in parser.headings if h not in skip]
    return text, headings


def main():
    PROMPTS.mkdir(exist_ok=True)
    KB.mkdir(exist_ok=True)
    index = {}
    for page in sorted(HERE.glob("*.html")):
        source = page.read_text(encoding="utf-8")
        name = page.stem

        prompts = extract_prompts(source)
        (PROMPTS / f"{name}.json").write_text(
            json.dumps({"prompts": prompts}, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8", newline="\n",
        )

        text, headings = extract_text(source)
        (KB / f"{name}.txt").write_text(text + "\n", encoding="utf-8", newline="\n")
        index[name] = {"headings": headings}

    (KB / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"data built for {len(index)} guides  (prompts/, kb/)")


if __name__ == "__main__":
    main()
