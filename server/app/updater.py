"""Checks stories for changes, re-downloads EPUBs, and bumps versions."""
import asyncio
import json
import logging
import os
import random
import time
from pathlib import Path

from . import config, db, push
from .epubhash import content_hash, is_epub
from .sources.base import RateLimited, SourceError
from .sources.registry import SOURCES

log = logging.getLogger(__name__)
_locks: dict[int, asyncio.Lock] = {}


def _fandoms(meta, story: dict) -> dict:
    """Keep known fandoms if this source didn't report any."""
    return {"fandoms": json.dumps(meta.fandoms)} if meta.fandoms else {}


def epub_path(story_id: int) -> Path:
    return config.EPUB_DIR / f"{story_id}.epub"


def _poll_seconds(site: str) -> float:
    minutes = config.POLL_MINUTES_AO3 if site == "ao3" else config.POLL_MINUTES_FFN
    # Jitter so a big library doesn't hit the site in one burst.
    return minutes * 60 * random.uniform(0.85, 1.15)


async def check_story(story_id: int, force: bool = False) -> dict:
    """Check one story. `force` re-downloads even if the site says nothing changed
    (used for webhook hits and manual refresh, since edits don't always move the
    site's updated marker)."""
    lock = _locks.setdefault(story_id, asyncio.Lock())
    async with lock:
        story = db.get_story(story_id)
        if story is None:
            raise KeyError(story_id)
        src = SOURCES.get(story["site"])
        if src is None:
            raise SourceError("Imported file: there is no site to check for updates.")
        now = time.time()
        try:
            meta = await src.fetch_meta(story["site_id"])
            fields = dict(
                title=meta.title, author=meta.author, summary=meta.summary,
                **_fandoms(meta, story),
                total_chapters=meta.total_chapters, complete=int(meta.complete),
                words=meta.words, last_checked=now, error=None, error_count=0,
                next_check=now + _poll_seconds(story["site"]),
            )
            if meta.updated_date:
                fields["site_updated_date"] = meta.updated_date
            have_file = epub_path(story_id).exists()
            if force or not have_file or meta.site_updated != story["site_updated"]:
                change = await _download_and_compare(story, src, meta)
                fields.update(site_updated=meta.site_updated, chapters=meta.chapters, downloaded_at=now,
                              last_result="updated" if change else "same_text")
                if change:
                    fields.update(
                        content_hash=change["hash"], version=story["version"] + 1,
                        last_change=change["kind"], updated_at=now,
                    )
            else:
                # One page load, nothing changed since our download: no download needed.
                fields["last_result"] = "no_update"
            if db.get_story(story_id) is None:
                # Removed while we were downloading: discard instead of resurrecting it.
                epub_path(story_id).unlink(missing_ok=True)
                raise KeyError(story_id)
            db.update_story(story_id, **fields)
            updated = db.get_story(story_id)
            if fields.get("last_change") in ("new_chapter", "edited"):
                await push.notify_update(updated, fields["last_change"])
            return updated
        except RateLimited as e:
            # Wait longer after each refusal in a row (5, 10, 20, 40 min ... up to 6h),
            # never less than the site asked for. Retrying sooner only extends the block.
            count = story["error_count"] + 1
            wait = max(e.retry_after, min(300 * 2 ** (count - 1), 6 * 3600)) + 30
            db.update_story(
                story_id, last_checked=now, next_check=now + wait, error_count=count,
                error=f"{story['site'].upper()} is rate-limiting requests.",
            )
            raise
        except KeyError:
            raise
        except (SourceError, Exception) as e:  # noqa: BLE001
            count = story["error_count"] + 1
            backoff = min(2 ** count * 600, 24 * 3600)  # 20m, 40m, ... capped at a day
            msg = str(e) if isinstance(e, SourceError) else f"Unexpected error: {e}"
            if isinstance(e, SourceError):
                log.warning("story %s check failed: %s", story_id, msg)
            else:
                # Full traceback, so unexpected failures can be diagnosed from the logs.
                log.exception("story %s check failed unexpectedly", story_id)
            db.update_story(
                story_id, last_checked=now, error=msg, error_count=count,
                next_check=now + backoff,
            )
            raise


async def _download_and_compare(story: dict, src, meta) -> dict | None:
    tmp = epub_path(story["id"]).with_suffix(".tmp")
    try:
        await src.download_epub(story["site_id"], meta, tmp)
        return _store_if_changed(story, tmp, meta)
    finally:
        tmp.unlink(missing_ok=True)


def _store_if_changed(story: dict, tmp: Path, meta) -> dict | None:
    """Move `tmp` into place if its text differs from what we have. Returns the change."""
    final = epub_path(story["id"])
    if not is_epub(tmp):
        raise SourceError("Downloaded file is not a valid EPUB.")
    new_hash = content_hash(tmp)
    if new_hash == story["content_hash"] and final.exists():
        return None  # site marker moved but text is identical (e.g. kudos/tags)
    os.replace(tmp, final)
    if story["content_hash"] is None:
        kind = "added"
    elif meta.chapters > (story["chapters"] or 0):
        kind = "new_chapter"
    else:
        kind = "edited"
    return {"hash": new_hash, "kind": kind}


async def ingest_epub(story_id: int, data: bytes, meta) -> dict:
    """Store an EPUB the phone fetched itself (in-app AO3 browser or file import)."""
    lock = _locks.setdefault(story_id, asyncio.Lock())
    async with lock:
        story = db.get_story(story_id)
        if story is None:
            raise KeyError(story_id)
        now = time.time()
        tmp = epub_path(story_id).with_suffix(".upload")
        config.EPUB_DIR.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(data)
        try:
            change = _store_if_changed(story, tmp, meta)
        finally:
            tmp.unlink(missing_ok=True)
        fields = dict(
            title=meta.title, author=meta.author, summary=meta.summary or story["summary"],
            **_fandoms(meta, story),
            chapters=meta.chapters or story["chapters"],
            total_chapters=meta.total_chapters, complete=int(meta.complete),
            words=meta.words or story["words"], last_checked=now, error=None, error_count=0,
            downloaded_at=now, last_result="updated" if change else "same_text",
        )
        if meta.updated_date:
            fields["site_updated_date"] = meta.updated_date
        if meta.site_updated:
            fields["site_updated"] = meta.site_updated
        if story["site"] in SOURCES:
            fields["next_check"] = now + _poll_seconds(story["site"])
        if change:
            fields.update(
                content_hash=change["hash"], version=story["version"] + 1,
                last_change=change["kind"], updated_at=now,
            )
        db.update_story(story_id, **fields)
        return db.get_story(story_id)


async def scheduler_loop() -> None:
    log.info("scheduler started")
    while True:
        for story in db.due_stories(time.time()):
            try:
                await check_story(story["id"])
            except Exception:  # noqa: BLE001 - already recorded on the story
                pass
        await asyncio.sleep(config.SCHEDULER_TICK_SECONDS)
