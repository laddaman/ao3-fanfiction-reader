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
