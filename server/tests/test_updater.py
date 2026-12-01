import asyncio

import pytest

from app import db, updater
from app.sources.base import Source, SourceError, StoryMeta

from .conftest import make_epub


class FakeSource(Source):
    site = "ao3"

    def __init__(self):
        self.chapters = ["c1", "c2"]
        self.marker = "1"
        self.fail = False
        self.downloads = 0

    async def fetch_meta(self, site_id):
        if self.fail:
            raise SourceError("boom")
        return StoryMeta(title="T", author="A", chapters=len(self.chapters), site_updated=self.marker)

    async def download_epub(self, site_id, meta, dest):
        self.downloads += 1
        make_epub(dest, self.chapters, noise=str(self.downloads))


@pytest.fixture
def fake(tmp_data, monkeypatch):
    src = FakeSource()
    monkeypatch.setitem(updater.SOURCES, "ao3", src)
    pushes = []

    async def record(story, change):
        pushes.append(change)

    monkeypatch.setattr(updater.push, "notify_update", record)
    src.pushes = pushes
    return src


def run(coro):
    return asyncio.run(coro)


def test_lifecycle(fake):
    sid = db.insert_story("ao3", "1", "u")
    s = run(updater.check_story(sid))
    assert (s["version"], s["last_change"], s["chapters"]) == (1, "added", 2)

    # Nothing changed on site: no download.
    run(updater.check_story(sid))
    assert fake.downloads == 1

    # New chapter.
    fake.chapters.append("c3"); fake.marker = "2"
    s = run(updater.check_story(sid))
    assert (s["version"], s["last_change"], s["chapters"]) == (2, "new_chapter", 3)

    # Silent edit (marker unchanged) is caught by a forced check (webhook/manual).
    fake.chapters[0] = "c1 revised"
    s = run(updater.check_story(sid, force=True))
    assert (s["version"], s["last_change"]) == (3, "edited")

    # Forced check with identical text: re-downloaded, but no version bump.
    s = run(updater.check_story(sid, force=True))
    assert s["version"] == 3
    assert fake.pushes == ["new_chapter", "edited"]


def test_error_backoff(fake):
    sid = db.insert_story("ao3", "1", "u")
    fake.fail = True
    with pytest.raises(SourceError):
        run(updater.check_story(sid))
    s = db.get_story(sid)
    assert s["error"] == "boom" and s["error_count"] == 1 and s["next_check"] > s["last_checked"]


def test_rate_limit_is_visible(fake, monkeypatch):
    from app.sources.base import RateLimited

    async def limited(site_id):
        raise RateLimited(600)

    monkeypatch.setattr(fake, "fetch_meta", limited)
    sid = db.insert_story("ao3", "1", "u")
    waits = []
    for _ in range(3):
        db.update_story(sid, next_check=0)
        with pytest.raises(RateLimited):
            run(updater.check_story(sid))
        s = db.get_story(sid)
        waits.append(s["next_check"] - s["last_checked"])
    assert "rate-limiting" in s["error"]
    # Never sooner than AO3 asked (600s); grows with repeated refusals.
    assert waits[0] >= 600 and waits[2] > waits[1] > 600


def test_removed_during_check_is_not_resurrected(fake, monkeypatch):
    sid = db.insert_story("ao3", "1", "u")
    real = fake.download_epub

    async def download_then_delete(site_id, meta, dest):
        await real(site_id, meta, dest)
        db.delete_story(sid)

    monkeypatch.setattr(fake, "download_epub", download_then_delete)
    with pytest.raises(KeyError):
        run(updater.check_story(sid))
    assert db.get_story(sid) is None
    assert not updater.epub_path(sid).exists()


def test_unchanged_story_costs_one_page_load(fake, monkeypatch):
    calls = {"meta": 0}
    real_meta = fake.fetch_meta

    async def counting_meta(site_id):
        calls["meta"] += 1
        m = await real_meta(site_id)
        m.updated_date = "2026-11-20"
        return m

    monkeypatch.setattr(fake, "fetch_meta", counting_meta)
    sid = db.insert_story("ao3", "1", "u")
    s = run(updater.check_story(sid))
    assert s["last_result"] == "updated" and s["downloaded_at"] and fake.downloads == 1
    downloaded_at = s["downloaded_at"]

    s = run(updater.check_story(sid))  # nothing changed on AO3
    assert calls["meta"] == 2 and fake.downloads == 1
    assert s["last_result"] == "no_update" and s["site_updated_date"] == "2026-11-20"
    assert s["downloaded_at"] == downloaded_at and s["last_checked"] >= downloaded_at


def test_throttle_fails_fast_when_blocked():
    from app.sources.base import HostThrottle, RateLimited

    t = HostThrottle(0)
    t.back_off(600)
    with pytest.raises(RateLimited) as e:
        run(t.wait())
    assert e.value.retry_after > 500
