"""Push notifications through Expo's push service (no Firebase/APNs setup needed)."""
import logging

import httpx

from . import db

log = logging.getLogger(__name__)
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


async def notify_update(story: dict, change: str) -> None:
    tokens = db.device_tokens()
    if not tokens:
        return
    body = {
        "new_chapter": f"New chapter ({story['chapters']}/{story['total_chapters']})",
        "edited": "The author edited this story",
    }.get(change, "Story updated")
    messages = [
        {
            "to": t,
            "title": story["title"] or "Story updated",
            "body": body,
            "sound": "default",
            # Lets the app sync silently and jump to the story when tapped.
            "data": {"storyId": story["id"], "version": story["version"]},
        }
        for t in tokens
    ]
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            r = await client.post(EXPO_PUSH_URL, json=messages)
            for token, ticket in zip(tokens, r.json().get("data", [])):
                if ticket.get("details", {}).get("error") == "DeviceNotRegistered":
                    db.remove_device(token)
    except Exception as e:  # noqa: BLE001 - a failed push must never break an update
        log.warning("push failed: %s", e)
