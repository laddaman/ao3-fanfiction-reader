# Fanfic Reader

A mobile EPUB reader for AO3 and FanFiction.net that keeps each story's EPUB up to date on its own.

```
AO3 subscription email ──► Cloudflare Email Worker ──► POST /webhooks/email ─┐
                                                                             ▼
Scheduler (polls every few hours) ───────────────────────────────► server: check story
                                                                   ├─ AO3: AO3's own EPUB download
                                                                   └─ FFN: FanFicFare builds the EPUB
                                                                             │ text changed?
                                                                             ▼
                                               version++ ──► Expo push ──► app re-downloads EPUB
```

## How updates are detected
- **New AO3 chapters:** AO3 emails subscribers. Those emails go to the webhook, which re-downloads the work within seconds.
- **Edits:** every check compares a hash of the chapter text. Packaging changes such as timestamps or the title page are ignored, so only real text changes count as an update. Forced checks (webhook hits and manual refresh) always re-download, because edits don't always change AO3's "updated" date.
- **FFN:** no notifications, so with `AUTO_CHECK=true` the server polls (`POLL_MINUTES_FFN`); automatic checks are off by default. FFN is behind Cloudflare and sometimes blocks FanFicFare. Those failures show on the story and are retried with increasing waits.
- Requests to each site are throttled (`MIN_REQUEST_GAP_SECONDS`), and 429/Retry-After responses are honored. These sites are volunteer-run, so please keep the limits.

## Quick home setup
On an always-on computer with Docker and Tailscale installed and logged in:
```bash
git clone https://github.com/laddaman/ao3-fanfiction-reader && cd ao3-fanfiction-reader
./setup.sh
```
It generates secrets, starts the server and a gatekeeper (`docker-compose.yml`), shares the API
privately with your Tailscale devices on port 8443, and makes only `/webhooks/email` public through
Tailscale Funnel (`deploy/Caddyfile`). At the end it prints the address and token to enter in the app.
Before the first run, turn on MagicDNS and HTTPS certificates in the Tailscale admin console.

## Server (`server/`)
```bash
cd server
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env   # fill in API_TOKEN and EMAIL_WEBHOOK_SECRET
set -a; . ./.env; set +a
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
.venv/bin/pytest       # tests
```
Or use Docker: `docker build -t fanfic server && docker run -p 8000:8000 --env-file server/.env -v fanfic-data:/data fanfic`.
The server must be reachable from your phone over HTTPS: a small VPS with Caddy, or a home server behind Tailscale or a Cloudflare Tunnel.

API (Bearer token): `GET/POST /stories`, `GET/DELETE /stories/{id}`, `POST /stories/{id}/refresh`, `GET /stories/{id}/epub`, `POST /devices`.

## AO3 email → webhook (`email-worker/`)
1. Put a domain on Cloudflare and turn on **Email Routing**.
2. `cd email-worker && npx wrangler deploy && npx wrangler secret put WEBHOOK_URL` (value: `https://your-server/webhooks/email?secret=<EMAIL_WEBHOOK_SECRET>`).
3. Route e.g. `ao3@yourdomain.com` to the worker.
4. Get AO3's emails there: either change your AO3 account email to that address, or set a filter in your normal inbox that forwards mail from `do-not-reply@archiveofourown.org`. (Gmail asks the forwarding address to confirm first. The worker drops non-AO3 senders, so temporarily allow the confirmation email in `worker.js`.)
5. Subscribe to works on AO3 as usual. Set `AUTO_ADD_FROM_EMAIL=true` to have subscribed works appear in the library automatically.

Mailgun and Postmark inbound webhooks also work: point them at the same URL.

## App (`app/`, Expo React Native)
```bash
cd app && npm install
npx expo start          # quick UI testing in Expo Go (push notifications need a dev build)
npx eas init            # once; creates the projectId that push tokens need
npx eas build --profile development --platform android   # or ios
```
In the app, open **Settings** and enter the server URL and API token. Paste story links to add them. Long-press a story to refresh it or remove it.
Reading position is saved per story and carried over when new chapters are appended.

## Known limits / next steps
- AO3 works restricted to logged-in users need `AO3_SESSION_COOKIE`.
- Next ideas: an Android share-sheet "Add to Fanfic Reader" option, background fetch when push is unavailable, an offline-first read queue, and multiple users.
