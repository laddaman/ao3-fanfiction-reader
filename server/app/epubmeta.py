"""Read title/author/AO3 info from an EPUB file (for uploads and imports)."""
import html
import re
import zipfile
from pathlib import Path

from .sources.base import StoryMeta

AO3_WORK_RE = re.compile(r"archiveofourown\.org/works/(\d+)")
_TAG = re.compile(r"<[^>]+>")


def _opf_text(z: zipfile.ZipFile) -> str:
    try:
        container = z.read("META-INF/container.xml").decode(errors="replace")
        m = re.search(r'full-path="([^"]+)"', container)
        if m:
            return z.read(m.group(1)).decode(errors="replace")
    except KeyError:
        pass
    for name in z.namelist():
        if name.lower().endswith(".opf"):
            return z.read(name).decode(errors="replace")
    return ""


def _dc(opf: str, field: str) -> str:
    m = re.search(rf"<dc:{field}[^>]*>(.*?)</dc:{field}>", opf, re.S | re.I)
    return html.unescape(_TAG.sub("", m.group(1))).strip() if m else ""


def _all_text(z: zipfile.ZipFile, limit: int = 3) -> str:
    """Text of the first few content files: AO3 puts its preface/stats there."""
    names = sorted(n for n in z.namelist() if re.search(r"\.x?html?$", n, re.I))
    return "\n".join(z.read(n).decode(errors="replace") for n in names[:limit])


def read_epub(path: Path) -> tuple[StoryMeta, str | None]:
    """Returns (metadata, AO3 work id if the EPUB came from AO3)."""
    with zipfile.ZipFile(path) as z:
        opf = _opf_text(z)
        text = _all_text(z)
    plain = html.unescape(_TAG.sub(" ", text))
    work = AO3_WORK_RE.search(opf) or AO3_WORK_RE.search(text)
    chapters, total = 0, "?"
    m = re.search(r"Chapters:\s*(\d+)\s*/\s*(\d+|\?)", plain)
    if m:
        chapters, total = int(m.group(1)), m.group(2)
    words = re.search(r"Words:\s*([\d,]+)", plain)
    fandoms = []
    fm = re.search(r"Fandoms?:\s*</dt>\s*<dd[^>]*>(.*?)</dd>", text, re.S | re.I)
    if fm:
        fandoms = [html.unescape(_TAG.sub("", a)).strip() for a in re.findall(r"<a[^>]*>(.*?)</a>", fm.group(1), re.S)]
    return (
        StoryMeta(
            title=_dc(opf, "title") or path.stem,
            author=_dc(opf, "creator") or "Unknown",
            chapters=chapters,
            total_chapters=total,
            complete=total != "?" and chapters == int(total),
            words=int(words.group(1).replace(",", "")) if words else None,
            summary=_dc(opf, "description"),
            fandoms=[f for f in fandoms if f],
        ),
        work.group(1) if work else None,
    )
