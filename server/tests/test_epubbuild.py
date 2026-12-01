import base64
import zipfile
from io import BytesIO
from xml.dom import minidom

import pytest
from fastapi.testclient import TestClient

from app import config, main
from app.epubbuild import build_epub
from app.epubhash import is_epub
from app.epubmeta import read_epub
from app.sources.ao3 import parse_work_page

from .conftest import FIXTURES

PAGE = (FIXTURES / "ao3_full_work_html_only.html").read_text()
H = {"Authorization": "Bearer tok"}


def test_parse_html_only_page():
    meta = parse_work_page(PAGE)
    assert (meta.title, meta.author, meta.chapters, meta.total_chapters) == ("What the River Keeps", "tidewriter", 2, "3")
    assert meta.extra["epub_url"] is None
    assert meta.site_updated == "1764500000"  # taken from the HTML download link


def test_build_epub_from_page(tmp_path):
    data = build_epub(PAGE, "What the River Keeps", "tidewriter", "A bridge & a river.",
                      "https://archiveofourown.org/works/555")
    p = tmp_path / "b.epub"
    p.write_bytes(data)
    assert is_epub(p)
    with zipfile.ZipFile(BytesIO(data)) as z:
        names = z.namelist()
        assert "OEBPS/chapter0001.xhtml" in names and "OEBPS/chapter0002.xhtml" in names
        for n in names:
            if n.endswith((".xhtml", ".opf", ".xml")):
                minidom.parseString(z.read(n))  # every file is well-formed XML
        ch1 = z.read("OEBPS/chapter0001.xhtml").decode()
        ch2 = z.read("OEBPS/chapter0002.xhtml").decode()
    assert "Chapter 1: Stones" in ch1 and "Nobody remembered" in ch1 and "Chapter Text" not in ch1
    assert "<em>fold</em>" in ch2 and "alert(1)" not in ch2
    assert "“It keeps what you give it,” he said\u00a0— quietly… café ©" in ch2
    assert "&ldquo;" not in ch2 and "<br/>" in ch2
    meta, work_id = read_epub(p)
    assert (meta.title, meta.author, work_id) == ("What the River Keeps", "tidewriter", "555")
    # Building twice gives the same text fingerprint (no spurious "edited").
    p2 = tmp_path / "c.epub"
    p2.write_bytes(build_epub(PAGE, "What the River Keeps", "tidewriter", "", "https://archiveofourown.org/works/555"))
    from app.epubhash import content_hash
    assert content_hash(p) == content_hash(p2)


@pytest.fixture
def client(tmp_data, monkeypatch):
    monkeypatch.setattr(config, "API_TOKEN", "tok")
    monkeypatch.setattr(config, "DISABLE_SCHEDULER", True)
    with TestClient(main.app) as c:
        yield c


def test_upload_page_html_only(client):
    s = client.post("/stories/upload", json={"page_html": PAGE}, headers=H).json()
    assert (s["site"], s["title"], s["chapters"], s["version"], s["has_epub"]) == ("ao3", "What the River Keeps", 2, 1, True)
    assert client.get(f"/stories/{s['id']}/epub", headers=H).status_code == 200
    assert client.post("/stories/upload", json={}, headers=H).status_code == 400


def test_ao3_formatting_torture_page():
    """Formatting AO3 stories really use: notes, work skins, embeds, comments, control chars."""
    page = (FIXTURES / "ao3_torture.html").read_text()
    meta = parse_work_page(page)
    assert meta.author == "writer_one, writer_two"
    data = build_epub(page, meta.title, meta.author, meta.summary, "https://archiveofourown.org/works/777")
    with zipfile.ZipFile(BytesIO(data)) as z:
        files = {n: z.read(n).decode() for n in z.namelist() if n.endswith((".xhtml", ".opf", ".xml"))}
    for name, text in files.items():
        minidom.parseString(text.encode())  # strict XML, like the reader
    text = "\n".join(v for k, v in sorted(files.items()) if k.startswith("OEBPS/chapter"))
    for needle in ("WORK BEGINNING NOTE", "CH1 BEGINNING NOTE", "CH1 END NOTE", "WORK END NOTE",
                   "CH3 SUMMARY", "Hidden text", "Old center tag", "[Video: open in browser]"):
        assert needle in text, needle
    assert text.count("CH1 BEGINNING NOTE") == 1
    assert "author comment" not in text and "\x0b" not in text and "<iframe" not in text
    assert 'style="text-align: center"' in text and "color" not in text.split("<body>", 1)[1]
    assert "https://archiveofourown.org/images/only.png" in text
    assert "<h2>Chapter 3</h2>" in text  # no dangling colon
