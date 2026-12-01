import asyncio
import re
import time
from dataclasses import dataclass, field
from pathlib import Path


class SourceError(Exception):
    """A fetch failed in a way worth showing to the user."""


class RateLimited(SourceError):
    def __init__(self, retry_after: float):
        super().__init__(f"rate limited, retry after {retry_after:.0f}s")
        self.retry_after = retry_after


@dataclass
class StoryMeta:
    title: str
    author: str
    chapters: int
    total_chapters: str = "?"
    complete: bool = False
    words: int | None = None
    summary: str = ""
    fandoms: list[str] = field(default_factory=list)
    # Any string that changes when the site considers the story updated.
    site_updated: str = ""
    # Human-readable date the site says the story was last updated (e.g. "2026-11-29").
    updated_date: str = ""
    extra: dict = field(default_factory=dict)


class HostThrottle:
    """Enforces a minimum gap between requests to one host, across all tasks."""

    def __init__(self, min_gap: float):
        self.min_gap = min_gap
        self._lock = asyncio.Lock()
        self._last = 0.0
        self._blocked_until = 0.0

    async def wait(self, max_block_wait: float = 30) -> None:
        async with self._lock:
            now = time.monotonic()
            blocked = self._blocked_until - now
            if blocked > max_block_wait:
                # The site told us to back off. Waiting here would only pile up requests.
                raise RateLimited(blocked)
            delay = max(self._last + self.min_gap, self._blocked_until) - now
            if delay > 0:
                await asyncio.sleep(delay)
            self._last = time.monotonic()

    def back_off(self, seconds: float) -> None:
        self._blocked_until = max(self._blocked_until, time.monotonic() + seconds)


class Source:
    site: str
    url_re: re.Pattern

    def parse_url(self, url: str) -> str | None:
        m = self.url_re.search(url)
        return m.group(1) if m else None

    def canonical_url(self, site_id: str) -> str:
        raise NotImplementedError

    async def fetch_meta(self, site_id: str) -> StoryMeta:
        raise NotImplementedError

    async def download_epub(self, site_id: str, meta: StoryMeta, dest: Path) -> None:
        raise NotImplementedError
