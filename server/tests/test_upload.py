import base64
import zipfile

import pytest
from fastapi.testclient import TestClient

from app import config, db, main

from .conftest import FIXTURES

H = {"Authorization": "Bearer tok"}


def ao3_like_epub(path, chapters, work_id="123456", title="The Long Way Home"):
    """EPUB shaped like AO3's: OPF metadata plus a preface with the work URL and stats."""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml",
                   '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')
        z.writestr("OEBPS/content.opf",
                   f'<package><metadata><dc:title>{title}</dc:title><dc:creator>someone</dc:creator>'
                   f'</metadata></package>')
        preface = (f'<html><body><a href="http://archiveofourown.org/works/{work_id}">link</a>'
                   f'<dl><dt>Fandom:</dt><dd><a href="/tags/x">Haikyuu!!</a></dd><dt>Words:</dt><dd>4,210</dd><dt>Chapters:</dt><dd>{len(chapters)}/?</dd></dl></body></html>')
        z.writestr("OEBPS/0000_preface.xhtml", preface if work_id else "<html><body>Preface</body></html>")
        for i, text in enumerate(chapters, 1):
            z.writestr(f"OEBPS/{i:04d}_chapter.xhtml", f"<html><body><p>{text}</p></body></html>")


def b64(path):
    return base64.b64encode(path.read_bytes()).decode()


@pytest.fixture
def client(tmp_data, monkeypatch):
    monkeypatch.setattr(config, "API_TOKEN", "tok")
    monkeypatch.setattr(config, "DISABLE_SCHEDULER", True)

    async def no_network(story_id, force):  # adding a story must not contact AO3 in tests
        pass

    monkeypatch.setattr(main, "_check_quietly", no_network)
    with TestClient(main.app) as c:
        yield c


def test_import_ao3_epub_creates_and_updates_story(client, tmp_path):
    e1 = tmp_path / "a.epub"
    ao3_like_epub(e1, ["one", "two"])
    r = client.post("/stories/upload", json={"epub_base64": b64(e1)}, headers=H)
    assert r.status_code == 200, r.text
    s = r.json()
    assert (s["site"], s["title"], s["author"], s["chapters"], s["version"]) == (
        "ao3", "The Long Way Home", "someone", 2, 1)
    assert s["has_epub"] and s["words"] == 4210
    assert s["fandoms"] == ["Haikyuu!!"]

    # Importing a newer EPUB of the same work updates the same story.
    e2 = tmp_path / "b.epub"
    ao3_like_epub(e2, ["one", "two", "three"])
    s2 = client.post("/stories/upload", json={"epub_base64": b64(e2)}, headers=H).json()
    assert (s2["id"], s2["version"], s2["last_change"], s2["chapters"]) == (s["id"], 2, "new_chapter", 3)
    assert client.get(f"/stories/{s['id']}/epub", headers=H).status_code == 200


def test_upload_with_page_html_uses_page_metadata(client, tmp_path):
    sid = client.post("/stories", json={"url": "https://archiveofourown.org/works/123456"}, headers=H).json()["id"]
    e = tmp_path / "a.epub"
    ao3_like_epub(e, ["x"])
    html = (FIXTURES / "ao3_work.html").read_text()
    s = client.post("/stories/upload", json={"epub_base64": b64(e), "page_html": html, "story_id": sid},
                    headers=H).json()
    assert (s["id"], s["chapters"], s["words"], s["error"]) == (sid, 7, 45210, None)
    assert s["fandoms"] == ["Avatar: The Last Airbender", "Original Work"]
    assert db.get_story(sid)["site_updated"] == "1764400000"


def test_import_non_ao3_epub_is_never_polled(client, tmp_path):
    e = tmp_path / "a.epub"
    ao3_like_epub(e, ["hello"], work_id=None, title="My Own Book")
    s = client.post("/stories/upload", json={"epub_base64": b64(e)}, headers=H).json()
    assert (s["site"], s["title"]) == ("file", "My Own Book")
    assert db.due_stories(1e17) == []
    assert client.post(f"/stories/{s['id']}/refresh", headers=H).status_code == 400


def test_rejects_garbage(client):
    bad = base64.b64encode(b"<html>Retry later</html>").decode()
    assert client.post("/stories/upload", json={"epub_base64": bad}, headers=H).status_code == 400
    assert client.post("/stories/upload", json={"epub_base64": "!!!"}, headers=H).status_code == 400
