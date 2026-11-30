"""Fingerprint the *story text* inside an EPUB, ignoring packaging noise.

Zip timestamps, OPF metadata and generator title/log pages change on every
download, so hashing the whole file would report an "edit" every time.
"""
import hashlib
import re
import zipfile
from pathlib import Path

_SKIP = re.compile(r"(title_page|log_page|toc|nav|cover)\.x?html?$", re.I)
_TEXT = re.compile(r"\.x?html?$", re.I)
_WS = re.compile(rb"\s+")


def content_hash(epub_path: Path) -> str:
    h = hashlib.sha256()
    with zipfile.ZipFile(epub_path) as z:
        for name in sorted(z.namelist()):
            if not _TEXT.search(name) or _SKIP.search(name):
                continue
            h.update(name.encode())
            h.update(_WS.sub(b" ", z.read(name)))
    return h.hexdigest()


def is_epub(path: Path) -> bool:
    try:
        with zipfile.ZipFile(path) as z:
            return z.read("mimetype").strip() == b"application/epub+zip"
    except (zipfile.BadZipFile, KeyError, OSError):
        return False
