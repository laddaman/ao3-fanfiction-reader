import asyncio
import json
import base64
import binascii
import hmac
import logging
import time
from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import config, db, updater
from .epubmeta import read_epub
from .sources.ao3 import parse_work_page
from .sources.base import RateLimited, SourceError
from .email_webhook import ao3_work_ids, extract_text
from .sources.registry import SOURCES, identify

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("fanfic")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not config.API_TOKEN:
        raise RuntimeError("Set API_TOKEN before starting the server.")
    db.init()
    task = None if config.DISABLE_SCHEDULER else asyncio.create_task(updater.scheduler_loop())
    yield
    if task:
        task.cancel()


app = FastAPI(title="Fanfic Reader Sync", lifespan=lifespan)


def require_token(authorization: str = Header(default="")) -> None:
    token = authorization.removeprefix("Bearer ").strip()
    if not config.API_TOKEN or not hmac.compare_digest(token, config.API_TOKEN):
        raise HTTPException(401, "Bad or missing API token")


auth = [Depends(require_token)]


def public(story: dict) -> dict:
    keys = (
        "id", "site", "url", "title", "author", "summary", "chapters", "total_chapters",
        "complete", "words", "version", "last_change", "updated_at", "last_checked", "next_check",
        "error", "site_updated_date", "downloaded_at", "last_result",
    )
    out = {k: story[k] for k in keys}
    out["complete"] = bool(out["complete"])
    out["fandoms"] = json.loads(story.get("fandoms") or "[]")
    out["has_epub"] = updater.epub_path(story["id"]).exists()
    return out


async def _check_quietly(story_id: int, force: bool) -> None:
    try:
        await updater.check_story(story_id, force=force)
    except Exception:  # noqa: BLE001 - error is stored on the story
        pass


class AddStory(BaseModel):
    url: str


class UploadEpub(BaseModel):
    # Either the EPUB itself, or (when AO3 offers no EPUB) the full-work page HTML
    # in page_html, from which the server builds one.
    epub_base64: str | None = None
    # HTML of the AO3 work page the EPUB was fetched from (gives accurate metadata).
    page_html: str | None = None
    # Existing story to update; omitted for a new import.
    story_id: int | None = None


class Device(BaseModel):
    push_token: str


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/stories", dependencies=auth)
def list_stories():
    return [public(s) for s in db.list_stories()]


@app.post("/stories", dependencies=auth, status_code=201)
async def add_story(body: AddStory, bg: BackgroundTasks):
    found = identify(body.url)
    if not found:
        raise HTTPException(400, "Only AO3 and FanFiction.net story links are supported.")
    src, site_id = found
    existing = db.find_story(src.site, site_id)
    if existing:
        return public(existing)
    story_id = db.insert_story(src.site, site_id, src.canonical_url(site_id))
    db.update_story(story_id, title=f"Fetching {src.site.upper()} {site_id}…")
    bg.add_task(_check_quietly, story_id, True)
    return public(db.get_story(story_id))


@app.get("/stories/{story_id}", dependencies=auth)
def get_story(story_id: int):
    story = db.get_story(story_id)
    if not story:
        raise HTTPException(404)
    return public(story)


@app.post("/stories/{story_id}/refresh", dependencies=auth)
async def refresh_story(story_id: int, force: bool = False):
    """Check one story now and say what happened.

    Normally one page load: if the site's "updated" date hasn't moved since our download,
    nothing is downloaded. `force=true` re-downloads regardless (for silent edits).
    """
    story = db.get_story(story_id)
    if not story:
        raise HTTPException(404)
    if story["site"] == "file":
        raise HTTPException(400, "Imported files have no site to check for updates.")
    before = story["version"]
    try:
        updated = await updater.check_story(story_id, force=force)
    except RateLimited as e:
        raise HTTPException(429, f"{story['site'].upper()} is refusing requests right now. "
                                 f"Try again in about {max(1, round(e.retry_after / 60))} min.")
    except SourceError as e:
        raise HTTPException(502, str(e))
    except KeyError:
        raise HTTPException(404)
    return {
        "result": "updated" if updated["version"] > before else (updated["last_result"] or "no_update"),
        "story": public(updated),
    }


_check_all_running = False


@app.post("/stories/check-all", dependencies=auth)
async def check_all(bg: BackgroundTasks):
    """Check every story once, one at a time (the per-site gap spaces requests out)."""
    global _check_all_running
    ids = [s["id"] for s in db.list_stories() if s["site"] != "file"]
    if _check_all_running:
        return {"queued": 0, "already_running": True}

    async def run():
        global _check_all_running
        _check_all_running = True
        try:
            for sid in ids:
                try:
                    await updater.check_story(sid)
                except RateLimited:
                    break  # stop for now; the scheduler retries later
                except Exception:  # noqa: BLE001 - recorded on the story
                    pass
        finally:
            _check_all_running = False

    bg.add_task(run)
    return {"queued": len(ids), "already_running": False}


@app.delete("/stories/{story_id}", dependencies=auth, status_code=204)
def delete_story(story_id: int):
    db.delete_story(story_id)
    updater.epub_path(story_id).unlink(missing_ok=True)


@app.get("/stories/{story_id}/epub", dependencies=auth)
def get_epub(story_id: int):
    story = db.get_story(story_id)
    path = updater.epub_path(story_id)
    if not story or not path.exists():
        raise HTTPException(404, "EPUB not downloaded yet")
    return FileResponse(
        path, media_type="application/epub+zip",
        headers={"X-Story-Version": str(story["version"])},
        filename=f"{story['site']}-{story['site_id']}.epub",
    )


@app.post("/devices", dependencies=auth)
def register_device(body: Device):
    db.add_device(body.push_token)
    return {"ok": True}


@app.post("/webhooks/email")
async def email_webhook(request: Request, bg: BackgroundTasks, secret: str = ""):
    """Point your inbound-email provider here: POST /webhooks/email?secret=..."""
    if not config.EMAIL_WEBHOOK_SECRET or not hmac.compare_digest(secret, config.EMAIL_WEBHOOK_SECRET):
        raise HTTPException(401)
    body = await request.body()
    text = extract_text(body, request.headers.get("content-type", ""))
    refreshed, added = [], []
    for work_id in ao3_work_ids(text):
        story = db.find_story("ao3", work_id)
        if story is None and config.AUTO_ADD_FROM_EMAIL:
            sid = db.insert_story("ao3", work_id, SOURCES["ao3"].canonical_url(work_id))
            story = db.get_story(sid)
            added.append(work_id)
        elif story is not None:
            refreshed.append(work_id)
        if story is not None:
            # Webhooks can arrive in bursts; the per-host throttle spaces out requests.
            db.update_story(story["id"], next_check=time.time() + 3600)
            bg.add_task(_check_quietly, story["id"], True)
    log.info("email webhook: refreshed=%s added=%s", refreshed, added)
    return {"refreshed": refreshed, "added": added}


@app.post("/stories/upload", dependencies=auth)
async def upload_epub(body: UploadEpub):
    """EPUB fetched by the phone (in-app AO3 browser) or picked from its files."""
    if not body.epub_base64:
        return await _upload_from_page(body)
    try:
        data = base64.b64decode(body.epub_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "Not valid base64.")
    if len(data) > 100 * 1024 * 1024:
        raise HTTPException(413, "EPUB is larger than 100 MB.")

    tmp = config.DATA_DIR / f"upload-{time.time_ns()}.epub"
    tmp.write_bytes(data)
    try:
        try:
            meta, ao3_id = read_epub(tmp)
        except Exception:  # noqa: BLE001
            raise HTTPException(400, "That file is not a readable EPUB.")
    finally:
        tmp.unlink(missing_ok=True)
    if body.page_html:
        try:
            meta = parse_work_page(body.page_html)
        except SourceError:
            pass  # keep what the EPUB itself says

    if body.story_id is not None:
        story = db.get_story(body.story_id)
        if not story:
            raise HTTPException(404)
    elif ao3_id:
        story = db.find_story("ao3", ao3_id) or db.get_story(
            db.insert_story("ao3", ao3_id, SOURCES["ao3"].canonical_url(ao3_id)))
    else:
        file_id = f"{time.time_ns()}"
        story = db.get_story(db.insert_story("file", file_id, ""))
        db.update_story(story["id"], next_check=1e18)

    try:
        return public(await updater.ingest_epub(story["id"], data, meta))
    except SourceError as e:
        raise HTTPException(400, str(e))


async def _upload_from_page(body: UploadEpub):
    """Build the EPUB from a full-work AO3 page the phone loaded."""
    import re
    from .epubbuild import build_epub

    if not body.page_html:
        raise HTTPException(400, "Send epub_base64 or page_html.")
    try:
        meta = parse_work_page(body.page_html)
    except SourceError as e:
        raise HTTPException(400, str(e))
    if body.story_id is not None:
        story = db.get_story(body.story_id)
        if not story:
            raise HTTPException(404)
        work_id = story["site_id"]
    else:
        m = re.search(r'/works/(\d+)', body.page_html)
        if not m:
            raise HTTPException(400, "Couldn't tell which AO3 work this page is.")
        work_id = m.group(1)
        story = db.find_story("ao3", work_id) or db.get_story(
            db.insert_story("ao3", work_id, SOURCES["ao3"].canonical_url(work_id)))
    try:
        data = build_epub(body.page_html, meta.title, meta.author, meta.summary,
                          SOURCES["ao3"].canonical_url(work_id))
        return public(await updater.ingest_epub(story["id"], data, meta))
    except SourceError as e:
        raise HTTPException(400, str(e))
