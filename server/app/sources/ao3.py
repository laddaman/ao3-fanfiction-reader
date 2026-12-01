"""AO3: read the work page, then use AO3's own EPUB download link."""
import re
from pathlib import Path
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup

from .. import config
from ..epubbuild import build_epub
from .base import HostThrottle, RateLimited, Source, SourceError, StoryMeta

BASE = "https://archiveofourown.org"
_throttle = HostThrottle(config.MIN_REQUEST_GAP_SECONDS)


def _int(text: str | None) -> int | None:
    if not text:
        return None
    digits = re.sub(r"[^\d]", "", text)
    return int(digits) if digits else None


def parse_work_page(html: str) -> StoryMeta:
    soup = BeautifulSoup(html, "html.parser")

    if soup.select_one("#signin") and not soup.select_one("h2.title"):
        raise SourceError(
            "This work is restricted to logged-in AO3 users. Set AO3_SESSION_COOKIE on the server."
        )
    title_el = soup.select_one("h2.title")
    if not title_el:
        raise SourceError("Could not find the work title; the page layout may have changed.")

    authors = [a.get_text(strip=True) for a in soup.select('h3.byline a[rel="author"]')]
    chapters_txt = (soup.select_one("dd.chapters") or soup.new_tag("x")).get_text(strip=True)
    posted, _, total = chapters_txt.partition("/")
    total = total or "?"
    status_label = soup.select_one("dt.status")
    status_value = soup.select_one("dd.status") or soup.select_one("dd.published")
    complete = total != "?" and posted == total

    epub_link = None
    for a in soup.select("li.download a"):
        if a.get_text(strip=True).upper() == "EPUB":
            epub_link = urljoin(BASE, a["href"])
            break
    # Any download link carries ?updated_at=<unix>, which AO3 bumps on every update.
    # (AO3 sometimes offers only HTML, so the EPUB link may be missing.)
    any_dl = next((urljoin(BASE, a["href"]) for a in soup.select("li.download a[href*='updated_at=']")), "")
    m = re.search(r"updated_at=(\d+)", epub_link or any_dl)
    site_updated = m.group(1) if m else (
        f"{status_value.get_text(strip=True)}|{posted}" if status_value else posted)

    fandoms = [a.get_text(strip=True) for a in soup.select("dd.fandom a.tag")]
    summary_el = soup.select_one("div.summary blockquote")
    return StoryMeta(
        title=title_el.get_text(strip=True),
        author=", ".join(authors) or "Anonymous",
        chapters=_int(posted) or 1,
        total_chapters=total,
        complete=complete or (status_label is not None and "Completed" in status_label.get_text()),
        words=_int((soup.select_one("dd.words") or soup.new_tag("x")).get_text()),
        summary=summary_el.get_text("\n", strip=True) if summary_el else "",
        fandoms=fandoms,
        site_updated=site_updated,
        updated_date=status_value.get_text(strip=True) if status_value else "",
        extra={"epub_url": epub_link},
    )


def parse_retry_after(value: str | None, default: float = 300) -> float:
    """Retry-After is either seconds or an HTTP date."""
    if not value:
        return default
    try:
        return max(float(value), 1)
    except ValueError:
        pass
    try:
        from email.utils import parsedate_to_datetime
        import time
        return max(parsedate_to_datetime(value).timestamp() - time.time(), 1)
    except (TypeError, ValueError):
        return default


class AO3(Source):
    site = "ao3"
    url_re = re.compile(r"archiveofourown\.org/(?:collections/[^/]+/)?works/(\d+)")

    def canonical_url(self, site_id: str) -> str:
        return f"{BASE}/works/{site_id}"

    def _client(self) -> httpx.AsyncClient:
        cookies = {"view_adult": "true"}
        if config.AO3_SESSION_COOKIE:
            cookies["_otwarchive_session"] = config.AO3_SESSION_COOKIE
        return httpx.AsyncClient(
            headers={"User-Agent": config.USER_AGENT},
            cookies=cookies,
            follow_redirects=True,
            timeout=60,
        )

    async def _get(self, client: httpx.AsyncClient, url: str) -> httpx.Response:
        await _throttle.wait()
        r = await client.get(url)
        if r.status_code in (429, 503):
            retry = parse_retry_after(r.headers.get("Retry-After"))
            _throttle.back_off(retry)
            raise RateLimited(retry)
        if r.status_code == 404:
            raise SourceError("Work not found (deleted, or restricted to logged-in users).")
        r.raise_for_status()
        return r

    async def fetch_meta(self, site_id: str) -> StoryMeta:
        async with self._client() as client:
            r = await self._get(client, f"{BASE}/works/{site_id}?view_adult=true")
            return parse_work_page(r.text)

    async def download_epub(self, site_id: str, meta: StoryMeta, dest: Path) -> None:
        async with self._client() as client:
            if meta.extra.get("epub_url"):
                r = await self._get(client, meta.extra["epub_url"])
                dest.write_bytes(r.content)
                return
            # No EPUB offered: build one from the full-work page.
            r = await self._get(client, f"{BASE}/works/{site_id}?view_adult=true&view_full_work=true")
            dest.write_bytes(build_epub(r.text, meta.title, meta.author, meta.summary,
                                        self.canonical_url(site_id)))
