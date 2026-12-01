"""Tiny SQLite layer. One user, so plain sqlite3 is plenty."""
import sqlite3
import time
from contextlib import contextmanager

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS stories (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    site          TEXT NOT NULL,           -- 'ao3' | 'ffn'
    site_id       TEXT NOT NULL,
    url           TEXT NOT NULL,
    title         TEXT,
    author        TEXT,
    summary       TEXT,
    fandoms       TEXT DEFAULT '[]',   -- JSON list of fandom names
    chapters      INTEGER DEFAULT 0,
    total_chapters TEXT,                   -- '12' or '?'
    complete      INTEGER DEFAULT 0,
    words         INTEGER,
    site_updated  TEXT,                    -- site's own "updated" marker
    site_updated_date TEXT,                -- site's human-readable updated date
    downloaded_at REAL,                    -- when our EPUB was last (re)downloaded
    last_result   TEXT,                    -- outcome of last check: no_update | updated | same_text
    content_hash  TEXT,                    -- hash of chapter text inside the epub
    version       INTEGER DEFAULT 0,       -- bumps whenever the epub content changes
    last_change   TEXT,                    -- 'new_chapter' | 'edited' | 'added'
    updated_at    REAL,                    -- when version last bumped (unix)
    last_checked  REAL,
    next_check    REAL DEFAULT 0,
    error         TEXT,
    error_count   INTEGER DEFAULT 0,
    created_at    REAL,
    UNIQUE(site, site_id)
);
CREATE TABLE IF NOT EXISTS devices (
    push_token TEXT PRIMARY KEY,
    created_at REAL
);
"""


def init() -> None:
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.EPUB_DIR.mkdir(parents=True, exist_ok=True)
    with connect() as c:
        c.executescript(SCHEMA)
        # Columns added after the first release: add them to existing databases.
        cols = {r[1] for r in c.execute("PRAGMA table_info(stories)")}
        for name, decl in (("fandoms", "TEXT DEFAULT '[]'"), ("site_updated_date", "TEXT"),
                           ("downloaded_at", "REAL"), ("last_result", "TEXT")):
            if name not in cols:
                c.execute(f"ALTER TABLE stories ADD COLUMN {name} {decl}")


@contextmanager
def connect():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def get_story(story_id: int) -> dict | None:
    with connect() as c:
        row = c.execute("SELECT * FROM stories WHERE id=?", (story_id,)).fetchone()
    return dict(row) if row else None


def find_story(site: str, site_id: str) -> dict | None:
    with connect() as c:
        row = c.execute(
            "SELECT * FROM stories WHERE site=? AND site_id=?", (site, site_id)
        ).fetchone()
    return dict(row) if row else None


def list_stories() -> list[dict]:
    with connect() as c:
        rows = c.execute("SELECT * FROM stories ORDER BY updated_at DESC").fetchall()
    return [dict(r) for r in rows]


def insert_story(site: str, site_id: str, url: str) -> int:
    with connect() as c:
        cur = c.execute(
            "INSERT INTO stories (site, site_id, url, created_at, updated_at) VALUES (?,?,?,?,?)",
            (site, site_id, url, time.time(), time.time()),
        )
        return cur.lastrowid


def update_story(story_id: int, **fields) -> None:
    if not fields:
        return
    cols = ", ".join(f"{k}=?" for k in fields)
    with connect() as c:
        c.execute(f"UPDATE stories SET {cols} WHERE id=?", (*fields.values(), story_id))


def delete_story(story_id: int) -> None:
    with connect() as c:
        c.execute("DELETE FROM stories WHERE id=?", (story_id,))


def due_stories(now: float) -> list[dict]:
    with connect() as c:
        rows = c.execute(
            "SELECT * FROM stories WHERE next_check <= ? AND site != 'file' ORDER BY next_check", (now,)
        ).fetchall()
    return [dict(r) for r in rows]


def add_device(token: str) -> None:
    with connect() as c:
        c.execute(
            "INSERT OR IGNORE INTO devices (push_token, created_at) VALUES (?,?)",
            (token, time.time()),
        )


def remove_device(token: str) -> None:
    with connect() as c:
        c.execute("DELETE FROM devices WHERE push_token=?", (token,))


def device_tokens() -> list[str]:
    with connect() as c:
        return [r[0] for r in c.execute("SELECT push_token FROM devices")]
