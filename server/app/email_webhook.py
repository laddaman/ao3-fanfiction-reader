"""Turn a forwarded AO3 subscription email into a list of work IDs.

Accepts whatever the inbound-email provider sends: raw MIME (Cloudflare Email
Workers, SES), JSON (Postmark, SendGrid parse) or form fields (Mailgun).
"""
import email
import email.policy
import json
import re
from urllib.parse import parse_qs

WORK_RE = re.compile(r"archiveofourown\.org/works/(\d+)")


def _mime_text(raw: bytes) -> str:
    msg = email.message_from_bytes(raw, policy=email.policy.default)
    parts = []
    for part in msg.walk():
        if part.get_content_maintype() == "text":
            try:
                parts.append(part.get_content())
            except (LookupError, ValueError):
                payload = part.get_payload(decode=True) or b""
                parts.append(payload.decode(errors="replace"))
    return "\n".join(parts)


def _strings(obj) -> list[str]:
    if isinstance(obj, str):
        return [obj]
    if isinstance(obj, dict):
        return [s for v in obj.values() for s in _strings(v)]
    if isinstance(obj, list):
        return [s for v in obj for s in _strings(v)]
    return []


def extract_text(body: bytes, content_type: str) -> str:
    ct = content_type.lower()
    if "json" in ct:
        try:
            return "\n".join(_strings(json.loads(body)))
        except json.JSONDecodeError:
            pass
    if "x-www-form-urlencoded" in ct:
        return "\n".join(v for vals in parse_qs(body.decode(errors="replace")).values() for v in vals)
    if b"\nSubject:" in body[:20000] or body.startswith(b"Received:") or b"MIME-Version" in body[:20000]:
        return _mime_text(body)
    return body.decode(errors="replace")


def ao3_work_ids(text: str) -> list[str]:
    seen: dict[str, None] = {}
    for m in WORK_RE.finditer(text):
        seen.setdefault(m.group(1), None)
    return list(seen)
