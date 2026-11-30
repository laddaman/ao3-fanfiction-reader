from app.epubhash import content_hash, is_epub

from .conftest import make_epub


def test_hash_ignores_packaging_noise(tmp_path):
    a, b, c = tmp_path / "a.epub", tmp_path / "b.epub", tmp_path / "c.epub"
    make_epub(a, ["one", "two"], noise="2026-01-01")
    make_epub(b, ["one", "two"], noise="2026-11-30")
    make_epub(c, ["one", "two (fixed typo)"], noise="2026-01-01")
    assert is_epub(a)
    assert content_hash(a) == content_hash(b)
    assert content_hash(a) != content_hash(c)


def test_not_epub(tmp_path):
    p = tmp_path / "x.epub"
    p.write_text("<html>Cloudflare challenge</html>")
    assert not is_epub(p)
