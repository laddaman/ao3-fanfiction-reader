"""Build an EPUB from an AO3 work page shown with ?view_full_work=true.

Used when AO3 doesn't offer an EPUB download (it sometimes only offers HTML).
"""
import html as htmlmod
import io
import re
import uuid
import zipfile

from urllib.parse import urljoin

from bs4 import BeautifulSoup, Comment

from .sources.base import SourceError

CSS = """body { font-family: serif; line-height: 1.5; }
h1, h2 { line-height: 1.3; }
.meta { color: #555; }
.notes { border-left: 3px solid #999; padding-left: 0.8em; margin: 1em 0; font-size: 0.95em; }
.notes h4 { margin: 0 0 0.3em 0; font-size: 0.9em; text-transform: uppercase; letter-spacing: 0.05em; }
blockquote { margin-left: 1em; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
td, th { border: 1px solid #999; padding: 0.2em 0.4em; }
pre { white-space: pre-wrap; }
p, li, td { overflow-wrap: break-word; }"""

BASE = "https://archiveofourown.org"
# Characters that are illegal in XML 1.0 (e.g. pasted vertical tabs / form feeds).
_BAD_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
_KEEP_ATTRS = {"href", "src", "alt", "title", "id", "colspan", "rowspan", "start", "style", "lang", "dir"}
# Inline styles worth keeping: layout/emphasis, never colors or fonts (they fight the
# reader's light/dark themes).
_KEEP_STYLE = {"text-align", "font-style", "font-weight", "text-decoration"}


def _xhtml(title: str, body: str) -> str:
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
        f'<head><title>{htmlmod.escape(title)}</title>'
        '<link rel="stylesheet" type="text/css" href="style.css"/></head>'
        f'<body>{body}</body></html>'
    )


def _filter_style(value: str) -> str:
    kept = []
    for decl in value.split(";"):
        prop, _, val = decl.partition(":")
        if prop.strip().lower() in _KEEP_STYLE and val.strip():
            kept.append(f"{prop.strip().lower()}: {val.strip()}")
    return "; ".join(kept)


def _clean(el) -> str:
    """Serialise AO3 markup as XHTML an EPUB reader will accept."""
    soup = BeautifulSoup(str(el), "html.parser")
    for c in soup.find_all(string=lambda t: isinstance(t, Comment)):
        c.extract()
    for bad in soup.select("script, style, form, input, button, select, textarea, .landmark"):
        bad.decompose()
    # Embeds can't play inside an EPUB: leave a link instead.
    for media in soup.select("iframe, audio, video, embed, object"):
        src = media.get("src") or media.get("data") or ""
        src = src or next((s.get("src") for s in media.select("source[src]")), "") or ""
        label = {"audio": "Audio", "video": "Video"}.get(media.name, "Embedded media")
        p = soup.new_tag("p")
        if src:
            a = soup.new_tag("a", href=urljoin(BASE, src))
            a.string = f"[{label}: open in browser]"
            p.append(a)
        else:
            p.string = f"[{label}]"
        media.replace_with(p)
    for c in soup.select("center"):
        c.name, c.attrs = "div", {"style": "text-align: center"}
    for f in soup.select("font, big"):
        f.unwrap()
    for tag in soup.find_all(True):
        align = tag.attrs.get("align")
        for attr in list(tag.attrs):
            if attr not in _KEEP_ATTRS:
                del tag.attrs[attr]
        style = _filter_style(tag.attrs.get("style", ""))
        if align and "text-align" not in style:
            style = f"text-align: {align}" + (f"; {style}" if style else "")
        if style:
            tag.attrs["style"] = style
        else:
            tag.attrs.pop("style", None)
        for attr in ("href", "src"):
            if attr in tag.attrs and not tag.attrs[attr].startswith(("#", "http:", "https:", "mailto:")):
                tag.attrs[attr] = urljoin(BASE, tag.attrs[attr])
    # "minimal" writes real characters (“ ” — …) instead of named entities like &ldquo;,
    # which XHTML readers reject, and self-closes void tags (<br/>, <img/>).
    return _BAD_XML.sub("", soup.decode(formatter="minimal"))


def _notes_block(label: str, el) -> str:
    if el is None:
        return ""
    body = el.select_one("blockquote.userstuff") or el
    return f'<div class="notes"><h4>{label}</h4>{_clean(body)}</div>'


def _chapter_title(ch, i: int) -> str:
    heading = ch.select_one("h3.title")
    if not heading:
        return f"Chapter {i}"
    title = re.sub(r"\s+", " ", heading.get_text()).strip()
    return re.sub(r"\s*:\s*$", "", title) or f"Chapter {i}"


def work_notes(page_html: str) -> tuple[str, str]:
    """(beginning notes, end notes) for the whole work, as XHTML blocks."""
    soup = BeautifulSoup(page_html, "html.parser")
    pre = soup.select_one(".preface.group:not(.chapter) > .notes")
    end = soup.select_one("#work_endnotes")
    return _notes_block("Work notes", pre), _notes_block("Work end notes", end)


def chapters_from_page(page_html: str) -> list[tuple[str, str]]:
    """[(chapter title, chapter XHTML body)] from a full-work AO3 page."""
    soup = BeautifulSoup(page_html, "html.parser")
    root = soup.select_one("#chapters")
    if root is None:
        raise SourceError("Couldn't find the story text on the AO3 page.")
    out = []
    chapters = root.select("div.chapter[id^=chapter-]")
    if chapters:
        for i, ch in enumerate(chapters, 1):
            text = ch.select_one('div.userstuff[role="article"]') or ch.select_one("div.userstuff")
            if text is None:
                continue
            title = _chapter_title(ch, i)
            summary = ch.select_one(".chapter.preface .summary")
            begin = next((n for n in ch.select(".chapter.preface .notes") if "end" not in (n.get("class") or [])), None)
            end = ch.select_one(".end.notes")
            body = (f"<h2>{htmlmod.escape(title)}</h2>"
                    + _notes_block("Chapter summary", summary)
                    + _notes_block("Notes", begin)
                    + _clean(text)
                    + _notes_block("End notes", end))
            out.append((title, body))
    else:
        text = root.select_one("div.userstuff") or root
        out.append(("Story", _clean(text)))
    if not out:
        raise SourceError("The AO3 page had no chapter text.")
    # Work-level notes: beginning notes before chapter 1, end notes after the last chapter.
    begin_notes, end_notes = work_notes(page_html)
    first_title, first_body = out[0]
    out[0] = (first_title, begin_notes + first_body if not first_body.startswith("<h2>")
              else first_body.replace("</h2>", "</h2>" + begin_notes, 1))
    last_title, last_body = out[-1]
    out[-1] = (last_title, last_body + end_notes)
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
