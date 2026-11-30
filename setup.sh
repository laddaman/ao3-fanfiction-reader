#!/usr/bin/env bash
# One-step home setup: creates secrets, starts the server, and connects Tailscale.
# Safe to run again; it keeps existing secrets and data.
set -euo pipefail
cd "$(dirname "$0")"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || fail "Docker is not installed. Get it from https://docs.docker.com/get-docker/"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing (the 'docker compose' command)."
command -v tailscale >/dev/null || fail "Tailscale is not installed. Get it from https://tailscale.com/download"
command -v openssl >/dev/null || fail "openssl is needed to generate secrets."

# 1. Secrets
ENV=server/.env
if [ ! -f "$ENV" ]; then
  cp server/.env.example "$ENV"
  say "Created $ENV"
fi
set_if_empty() {
  local key=$1
  if grep -qE "^$key=\s*$" "$ENV"; then
    local val; val=$(openssl rand -hex 32)
    sed -i.bak "s|^$key=.*|$key=$val|" "$ENV" && rm -f "$ENV.bak"
    echo "  generated $key"
  fi
}
set_if_empty API_TOKEN
set_if_empty EMAIL_WEBHOOK_SECRET
chmod 600 "$ENV"
get() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2-; }

# 2. Server
say "Building and starting the server (first run takes a few minutes)…"
docker compose up -d --build
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS http://127.0.0.1:8000/health >/dev/null || fail "Server did not start. See: docker compose logs fanfic"
echo "  server is up"

# 3. Tailscale
say "Connecting Tailscale…"
tailscale status >/dev/null 2>&1 || fail "Tailscale is not logged in. Run: sudo tailscale up"
SUDO=""; [ "$(id -u)" -ne 0 ] && SUDO="sudo"
# Private: the full API, reachable only by your own Tailscale devices (your phone).
$SUDO tailscale serve --bg --https=8443 http://127.0.0.1:8000
# Public: port 443 goes to the gatekeeper, which only passes /webhooks/email.
# The first time, Tailscale may print a link to approve Funnel for this machine.
if ! $SUDO tailscale funnel --bg http://127.0.0.1:8080; then
  echo "  Funnel was not enabled. Approve it with the link above, then run ./setup.sh again."
  echo "  (Everything else works without it; you just won't get AO3 email updates.)"
fi

HOST=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))' 2>/dev/null || true)
[ -n "$HOST" ] || HOST="<this-machine>.<your-tailnet>.ts.net"

say "Done! Current Tailscale sharing:"
$SUDO tailscale serve status || true

cat <<INFO

──────────────────────────────────────────────────────────────
In the app's Settings, enter:
  Server address:  https://$HOST:8443
  API token:       $(get API_TOKEN)

For the AO3 email worker, set WEBHOOK_URL to:
  https://$HOST/webhooks/email?secret=$(get EMAIL_WEBHOOK_SECRET)

Keep these private. They are also saved in $ENV.
──────────────────────────────────────────────────────────────
INFO
