"""Settings, read from environment variables (see .env.example)."""
import os
from pathlib import Path


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


DATA_DIR = Path(os.environ.get("DATA_DIR", "./data")).resolve()
EPUB_DIR = DATA_DIR / "epubs"
DB_PATH = DATA_DIR / "library.db"

# Bearer token the mobile app sends. Required.
API_TOKEN = os.environ.get("API_TOKEN", "")
# Secret appended to the inbound-email webhook URL (?secret=...). Required for that route.
EMAIL_WEBHOOK_SECRET = os.environ.get("EMAIL_WEBHOOK_SECRET", "")
# If true, AO3 works mentioned in a forwarded email are added to the library automatically.
AUTO_ADD_FROM_EMAIL = os.environ.get("AUTO_ADD_FROM_EMAIL", "false").lower() == "true"

# Polling intervals (minutes). AO3 chapter posts arrive by email, so AO3 polling
# mainly catches edits and is kept infrequent.
POLL_MINUTES_AO3 = _int("POLL_MINUTES_AO3", 360)
POLL_MINUTES_FFN = _int("POLL_MINUTES_FFN", 180)
# Minimum seconds between requests to the same site. Be polite: these are volunteer-run.
MIN_REQUEST_GAP_SECONDS = _int("MIN_REQUEST_GAP_SECONDS", 6)
SCHEDULER_TICK_SECONDS = _int("SCHEDULER_TICK_SECONDS", 60)
# Automatic background checks are off unless AUTO_CHECK=true. Updates are normally
# fetched from the phone (the app opens AO3 so you pass any bot check yourself).
AUTO_CHECK = os.environ.get("AUTO_CHECK", "false").lower() == "true"
DISABLE_SCHEDULER = not AUTO_CHECK or os.environ.get("DISABLE_SCHEDULER", "false").lower() == "true"

USER_AGENT = os.environ.get("USER_AGENT", "fanfic-reader/0.1 (personal EPUB updater)")
# Optional: a logged-in AO3 session cookie value (_otwarchive_session) for works
# restricted to registered users.
AO3_SESSION_COOKIE = os.environ.get("AO3_SESSION_COOKIE", "")
FANFICFARE_BIN = os.environ.get("FANFICFARE_BIN", "fanficfare")
