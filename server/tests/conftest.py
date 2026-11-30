import os
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
FIXTURES = Path(__file__).parent / "fixtures"


def make_epub(path: Path, chapters: list[str], noise: str = "") -> None:
    """Minimal EPUB; `noise` lands in metadata/title page and must not affect the hash."""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", "<container/>")
        z.writestr("OEBPS/content.opf", f"<package><meta>{noise}</meta></package>")
        z.writestr("OEBPS/title_page.xhtml", f"<html><body>Downloaded {noise}</body></html>")
        for i, text in enumerate(chapters, 1):
            z.writestr(f"OEBPS/file{i:04d}.xhtml", f"<html><body><p>{text}</p></body></html>")


@pytest.fixture
def tmp_data(tmp_path, monkeypatch):
    from app import config, db
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "EPUB_DIR", tmp_path / "epubs")
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "library.db")
    db.init()
    return tmp_path
