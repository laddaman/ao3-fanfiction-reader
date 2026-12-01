"""Build an EPUB from an AO3 work page shown with ?view_full_work=true.

Used when AO3 doesn't offer an EPUB download (it sometimes only offers HTML).
"""
import html as htmlmod
import io
import re
import uuid
import zipfile

from bs4 import BeautifulSoup

from .sources.base import SourceError

CSS = """body { font-family: serif; line-height: 1.5; }
h1, h2 { line-height: 1.3; } .meta { color: #555; } blockquote { margin-left: 1em; }"""


def _xhtml(title: str, body: str) -> str:
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
        f'<head><title>{htmlmod.escape(title)}</title>'
        '<link rel="stylesheet" type="text/css" href="style.css"/></head>'
        f'<body>{body}</body></html>'
    )


def _clean(el) -> str:
    """Serialise a tag's contents as XHTML-safe markup."""
    for bad in el.select("script, style, form, .landmark"):
        bad.decompose()
    # html.parser output + xml-ish fixes: self-close void elements.
    soup = BeautifulSoup(str(el), "html.parser")
    for tag in soup.find_all(True):
        for attr in list(tag.attrs):
            if attr not in ("href", "src", "alt", "title", "class", "id", "colspan", "rowspan"):
                del tag.attrs[attr]
    # "minimal" writes real characters (“ ” — …) instead of named entities like &ldquo;,
    # which XHTML readers reject, and self-closes void tags (<br/>, <img/>).
    return soup.decode(formatter="minimal")


def chapters_from_page(page_html: str) -> list[tuple[str, str]]:
    """[(chapter title, chapter XHTML body)] from a full-work AO3 page."""
    soup = BeautifulSoup(page_html, "html.parser")
    root = soup.select_one("#chapters")
    if root is None:
        raise SourceError("Couldn't find the story text on the AO3 page.")
    out = []
    chapters = root.select("div.chapter[id^=chapter-]") or root.select(":scope > div.chapter")
    if chapters:
        for i, ch in enumerate(chapters, 1):
            heading = ch.select_one("h3.title")
            title = re.sub(r"\s+", " ", heading.get_text()).strip() if heading else f"Chapter {i}"
            text = ch.select_one('div.userstuff[role="article"]') or ch.select_one("div.userstuff")
            if text is None:
                continue
            for h in text.select("h3.landmark"):
                h.decompose()
            notes = "".join(
                f'<div class="meta">{_clean(n)}</div>' for n in ch.select("div.chapter.preface .notes, div.notes.module")
                if "end" not in (n.get("class") or [])
            )
            out.append((title, f"<h2>{htmlmod.escape(title)}</h2>{notes}{_clean(text)}"))
    else:
        text = root.select_one("div.userstuff") or root
        out.append(("Story", _clean(text)))
    if not out:
        raise SourceError("The AO3 page had no chapter text.")
    return out


def build_epub(page_html: str, title: str, author: str, summary: str, work_url: str) -> bytes:
    chapters = chapters_from_page(page_html)
    book_id = f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, work_url or title)}"
    esc = htmlmod.escape
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml",
                   '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                   '</rootfiles></container>')
        z.writestr("OEBPS/style.css", CSS)
        preface = (f"<h1>{esc(title)}</h1><p>by {esc(author)}</p>"
                   f'<p class="meta"><a href="{esc(work_url)}">{esc(work_url)}</a></p>'
                   + (f"<blockquote>{esc(summary)}</blockquote>" if summary else ""))
        z.writestr("OEBPS/title_page.xhtml", _xhtml(title, preface))
        items, spine, nav = [], [], []
        for i, (ch_title, body) in enumerate(chapters, 1):
            name = f"chapter{i:04d}.xhtml"
            z.writestr(f"OEBPS/{name}", _xhtml(ch_title, body))
            items.append(f'<item id="c{i}" href="{name}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="c{i}"/>')
            nav.append(f'<li><a href="{name}">{esc(ch_title)}</a></li>')
        z.writestr("OEBPS/nav.xhtml", _xhtml("Contents",
                   f'<nav epub:type="toc"><h1>Contents</h1><ol>{"".join(nav)}</ol></nav>'))
        z.writestr("OEBPS/content.opf",
                   '<?xml version="1.0" encoding="utf-8"?>'
                   '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
                   '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
                   f'<dc:identifier id="id">{book_id}</dc:identifier><dc:title>{esc(title)}</dc:title>'
                   f'<dc:creator>{esc(author)}</dc:creator><dc:language>en</dc:language>'
                   f'<dc:source>{esc(work_url)}</dc:source><dc:description>{esc(summary)}</dc:description>'
                   '<meta property="dcterms:modified">2000-01-01T00:00:00Z</meta></metadata><manifest>'
                   '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
                   '<item id="css" href="style.css" media-type="text/css"/>'
                   '<item id="preface" href="title_page.xhtml" media-type="application/xhtml+xml"/>'
                   f'{"".join(items)}</manifest><spine><itemref idref="preface"/>{"".join(spine)}</spine></package>')
    return buf.getvalue()
