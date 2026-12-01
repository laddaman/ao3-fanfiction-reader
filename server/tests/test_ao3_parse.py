from app.sources.ao3 import AO3, parse_work_page
from app.sources.base import SourceError
from app.sources.registry import identify

from .conftest import FIXTURES
import pytest


def test_parse_work_page():
    meta = parse_work_page((FIXTURES / "ao3_work.html").read_text())
    assert meta.title == "The Long Way Home"
    assert meta.author == "someone"
    assert meta.chapters == 7
    assert meta.total_chapters == "?"
    assert not meta.complete
    assert meta.words == 45210
    assert meta.site_updated == "1764400000"
    assert meta.fandoms == ["Avatar: The Last Airbender", "Original Work"]
    assert meta.extra["epub_url"].startswith("https://archiveofourown.org/downloads/123456/")
    assert meta.extra["epub_url"].split("?")[0].endswith(".epub")


def test_restricted_work():
    with pytest.raises(SourceError, match="restricted"):
        parse_work_page('<html><form id="signin"></form></html>')


@pytest.mark.parametrize("url,site,sid", [
    ("https://archiveofourown.org/works/123456", "ao3", "123456"),
    ("https://archiveofourown.org/works/123456/chapters/789?view_adult=true", "ao3", "123456"),
    ("https://archiveofourown.org/collections/foo/works/42", "ao3", "42"),
    ("https://www.fanfiction.net/s/9876543/3/Some-Title", "ffn", "9876543"),
    ("https://m.fanfiction.net/s/111/1/", "ffn", "111"),
])
def test_identify(url, site, sid):
    src, site_id = identify(url)
    assert (src.site, site_id) == (site, sid)


def test_identify_unsupported():
    assert identify("https://example.com/s/1") is None


def test_parse_retry_after():
    from email.utils import formatdate
    import time
    from app.sources.ao3 import parse_retry_after
    assert parse_retry_after("120") == 120
    assert parse_retry_after(None) == 300
    assert parse_retry_after("garbage") == 300
    assert 500 < parse_retry_after(formatdate(time.time() + 600, usegmt=True)) <= 601


def test_updated_date():
    meta = parse_work_page((FIXTURES / "ao3_work.html").read_text())
    assert meta.updated_date == "2026-11-29"
