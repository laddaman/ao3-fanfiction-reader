import pytest
from fastapi.testclient import TestClient

from app import config, main


@pytest.fixture
def client(tmp_data, monkeypatch):
    monkeypatch.setattr(config, "API_TOKEN", "tok")
    monkeypatch.setattr(config, "EMAIL_WEBHOOK_SECRET", "sek")
    monkeypatch.setattr(config, "DISABLE_SCHEDULER", True)
    calls = []

    async def fake_check(story_id, force):
        calls.append((story_id, force))

    monkeypatch.setattr(main, "_check_quietly", fake_check)
    with TestClient(main.app) as c:
        c.calls = calls
        yield c


H = {"Authorization": "Bearer tok"}


def test_auth_required(client):
    assert client.get("/stories").status_code == 401


def test_add_and_webhook(client):
    r = client.post("/stories", json={"url": "https://archiveofourown.org/works/123456/chapters/1"}, headers=H)
    assert r.status_code == 201
    sid = r.json()["id"]
    assert client.post("/stories", json={"url": "https://archiveofourown.org/works/123456"}, headers=H).json()["id"] == sid
    assert client.post("/stories", json={"url": "https://example.com"}, headers=H).status_code == 400

    assert client.post("/webhooks/email?secret=wrong", content=b"x").status_code == 401
    r = client.post("/webhooks/email?secret=sek", content=b"see https://archiveofourown.org/works/123456 and /works/999",
                    headers={"content-type": "text/plain"})
    assert r.json() == {"refreshed": ["123456"], "added": []}
    assert client.calls == [(sid, True), (sid, True)]
    assert client.get(f"/stories/{sid}/epub", headers=H).status_code == 404


def test_old_database_gets_fandoms_column(tmp_path, monkeypatch):
    import sqlite3
    from app import db
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "EPUB_DIR", tmp_path / "epubs")
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "old.db")
    old = sqlite3.connect(tmp_path / "old.db")
    old.execute("CREATE TABLE stories (id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT, site_id TEXT, url TEXT,"
                " title TEXT, author TEXT, summary TEXT, chapters INTEGER, total_chapters TEXT, complete INTEGER,"
                " words INTEGER, site_updated TEXT, content_hash TEXT, version INTEGER, last_change TEXT,"
                " updated_at REAL, last_checked REAL, next_check REAL, error TEXT, error_count INTEGER,"
                " created_at REAL, UNIQUE(site, site_id))")
    old.execute("INSERT INTO stories (site, site_id, url, title, version, error_count) VALUES ('ao3','1','u','Kept',1,0)")
    old.commit(); old.close()
    db.init()
    s = db.get_story(1)
    assert s["title"] == "Kept" and s["fandoms"] == "[]"


def test_refresh_reports_result(tmp_data, monkeypatch):
    from app import updater
    from app.sources.base import RateLimited

    monkeypatch.setattr(config, "API_TOKEN", "tok")
    monkeypatch.setattr(config, "DISABLE_SCHEDULER", True)
    outcomes = iter(["no_update", "bump", "limited"])

    async def fake_check(story_id, force=False):
        from app import db
        o = next(outcomes)
        if o == "limited":
            raise RateLimited(300)
        s = db.get_story(story_id)
        if o == "bump":
            db.update_story(story_id, version=s["version"] + 1, last_result="updated")
        else:
            db.update_story(story_id, last_result="no_update", site_updated_date="2026-11-20")
        return db.get_story(story_id)

    monkeypatch.setattr(updater, "check_story", fake_check)
    monkeypatch.setattr(main, "_check_quietly", _noop)
    with TestClient(main.app) as c:
        sid = c.post("/stories", json={"url": "https://archiveofourown.org/works/5"}, headers=H).json()["id"]
        r = c.post(f"/stories/{sid}/refresh", headers=H).json()
        assert r["result"] == "no_update" and r["story"]["site_updated_date"] == "2026-11-20"
        assert c.post(f"/stories/{sid}/refresh", headers=H).json()["result"] == "updated"
        r = c.post(f"/stories/{sid}/refresh", headers=H)
        assert r.status_code == 429 and "refusing" in r.json()["detail"]


async def _noop(*args, **kwargs):
    pass
