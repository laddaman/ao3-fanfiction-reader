"""FanFiction.net via FanFicFare (FFN has no EPUB download of its own).

FFN sits behind Cloudflare and often blocks automated requests. FanFicFare
handles what it can; failures are reported on the story, not crashed on.
"""
import asyncio
import json
import re
import shutil
import tempfile
from pathlib import Path

from .. import config
from .base import HostThrottle, Source, SourceError, StoryMeta

_throttle = HostThrottle(config.MIN_REQUEST_GAP_SECONDS)


def meta_from_fff_json(data: dict) -> StoryMeta:
    status = str(data.get("status", ""))
    chapters = int(data.get("numChapters") or 0)
    words = re.sub(r"[^\d]", "", str(data.get("numWords", "")))
    return StoryMeta(
        title=data.get("title", "Untitled"),
        author=data.get("author", "Unknown"),
        chapters=chapters,
        total_chapters=str(chapters) if status == "Completed" else "?",
        complete=status == "Completed",
        words=int(words) if words else None,
        summary=data.get("description", ""),
        fandoms=[f.strip() for f in str(data.get("category", "")).split(",") if f.strip()],
        site_updated=f"{data.get('dateUpdated', '')}|{chapters}",
        updated_date=str(data.get('dateUpdated', '')),
    )


async def _run_fff(args: list[str], cwd: str) -> tuple[int, str, str]:
    exe = shutil.which(config.FANFICFARE_BIN)
    if not exe:
        raise SourceError("FanFicFare is not installed on the server.")
    exe = str(Path(exe).resolve())
    proc = await asyncio.create_subprocess_exec(
        exe, "--non-interactive", "-o", "is_adult=true", *args,
        cwd=cwd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=900)
    except asyncio.TimeoutError:
        proc.kill()
        raise SourceError("FanFicFare timed out.")
    return proc.returncode, out.decode(errors="replace"), err.decode(errors="replace")


def _extract_json(stdout: str) -> dict:
    start = stdout.find("{")
    if start < 0:
        raise SourceError("FanFicFare returned no metadata.")
    try:
        return json.JSONDecoder().raw_decode(stdout[start:])[0]
    except json.JSONDecodeError as e:
        raise SourceError(f"Unreadable FanFicFare output: {e}")


def _friendly(err: str) -> str:
    if "403" in err or "cloudflare" in err.lower():
        return "FanFiction.net blocked the request (Cloudflare). Will retry later."
    last = [line for line in err.strip().splitlines() if line.strip()]
    return last[-1][:300] if last else "FanFicFare failed."


class FFN(Source):
    site = "ffn"
    url_re = re.compile(r"(?:www\.|m\.)?fanfiction\.net/s/(\d+)")

    def canonical_url(self, site_id: str) -> str:
        return f"https://www.fanfiction.net/s/{site_id}/1/"

    async def fetch_meta(self, site_id: str) -> StoryMeta:
        await _throttle.wait()
        with tempfile.TemporaryDirectory() as tmp:
            code, out, err = await _run_fff(
                ["--meta-only", "--json-meta", self.canonical_url(site_id)], tmp
            )
        if code != 0:
            raise SourceError(_friendly(err))
        return meta_from_fff_json(_extract_json(out))

    async def download_epub(self, site_id: str, meta: StoryMeta, dest: Path) -> None:
        # Always a full download (not -u): -u only appends chapters and would miss edits.
        await _throttle.wait()
        with tempfile.TemporaryDirectory() as tmp:
            code, _, err = await _run_fff(
                ["-f", "epub", "-o", "output_filename=story.epub", self.canonical_url(site_id)], tmp
            )
            produced = Path(tmp) / "story.epub"
            if code != 0 or not produced.exists():
                raise SourceError(_friendly(err))
            shutil.move(produced, dest)
