from .ao3 import AO3
from .base import Source
from .ffn import FFN

SOURCES: dict[str, Source] = {s.site: s for s in (AO3(), FFN())}


def identify(url: str) -> tuple[Source, str] | None:
    for src in SOURCES.values():
        site_id = src.parse_url(url)
        if site_id:
            return src, site_id
    return None
