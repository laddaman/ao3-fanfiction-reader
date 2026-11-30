from app.sources.ffn import _extract_json, meta_from_fff_json


def test_meta_from_fanficfare_json():
    out = 'Some log line\n{"title": "Tale", "author": "Writer", "numChapters": "12", ' \
          '"numWords": "50,001", "status": "In-Progress", "dateUpdated": "2026-11-20"}\n'
    meta = meta_from_fff_json(_extract_json(out))
    assert (meta.title, meta.author, meta.chapters, meta.words) == ("Tale", "Writer", 12, 50001)
    assert meta.total_chapters == "?" and not meta.complete
    assert meta.site_updated == "2026-11-20|12"
