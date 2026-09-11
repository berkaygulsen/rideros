#!/usr/bin/env bash
# Sets DATABASE_URL in /etc/rider-os/api.env without it appearing in the shell
# history or on screen, then starts the API.
# Get the value from Supabase: Connect -> Session pooler (port 5432).
set -euo pipefail
ENV_FILE=/etc/rider-os/api.env

read -r -s -p "Supabase session pooler URL: " url
echo
if [ -z "$url" ]; then
  echo "empty, nothing changed" >&2
  exit 1
fi
case "$url" in
  postgres://*|postgresql://*) ;;
  *) echo "does not look like a postgres URL" >&2; exit 1 ;;
esac
case "$url" in
  *:6543/*) echo "that is the transaction pooler; use the session pooler (port 5432)" >&2; exit 1 ;;
esac

python3 - "$ENV_FILE" "$url" <<'PY'
import sys
path, url = sys.argv[1], sys.argv[2]
lines = open(path).read().splitlines()
out = [f"DATABASE_URL={url}" if l.startswith("DATABASE_URL=") else l for l in lines]
open(path, "w").write("\n".join(out) + "\n")
PY

systemctl restart rider-api
sleep 2
systemctl --no-pager --lines=10 status rider-api | tail -12
