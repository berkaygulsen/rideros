#!/usr/bin/env bash
# Sets DATABASE_URL in /etc/rider-os/api.env without it appearing on screen or
# in the shell history, then restarts the API and reports whether it came up.
# Get the value from Supabase: Connect -> Session pooler (port 5432).
set -euo pipefail
ENV_FILE=/etc/rider-os/api.env
BACKUP=$(mktemp)
cp "$ENV_FILE" "$BACKUP"

read -r -s -p "Supabase session pooler URL: " url
echo
# Strip whitespace the terminal may have picked up from the paste.
url="$(printf '%s' "$url" | tr -d '[:space:]')"

fail() { echo "HATA: $1" >&2; rm -f "$BACKUP"; exit 1; }

[ -n "$url" ] || fail "bos deger, hicbir sey degismedi"
case "$url" in
  postgres://*|postgresql://*) ;;
  *) fail "postgres URL'sine benzemiyor" ;;
esac
# A double paste leaves two URLs glued together, which is the most common slip.
occurrences=$(printf '%s' "$url" | grep -o 'postgres\(ql\)\?://' | wc -l | tr -d ' ')
[ "$occurrences" = "1" ] || fail "URL birden fazla kez yapistirilmis ($occurrences adet). Tek bir URL yapistir."
case "$url" in
  *'['*|*']'*) fail "koseli parantez var: [YOUR-PASSWORD] kismini gercek sifreyle degistir" ;;
esac
case "$url" in
  *:6543/*) fail "bu transaction pooler; session pooler (5432) kullan" ;;
esac

python3 - "$ENV_FILE" "$url" <<'PY'
import sys
path, url = sys.argv[1], sys.argv[2]
lines = open(path).read().splitlines()
out = [f"DATABASE_URL={url}" if l.startswith("DATABASE_URL=") else l for l in lines]
open(path, "w").write("\n".join(out) + "\n")
PY

systemctl restart rider-api
for _ in $(seq 1 15); do
  sleep 1
  if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    echo
    echo "API ayakta."
    curl -sS --max-time 3 http://127.0.0.1:8080/readyz && echo
    rm -f "$BACKUP"
    exit 0
  fi
done

echo
echo "API basladi ama saglikli degil; onceki ayar geri yuklendi." >&2
echo "Son hata:" >&2
journalctl -u rider-api -n 20 --no-pager -o cat 2>/dev/null | grep -o '"err":"[^"]*"' | tail -3 >&2
cp "$BACKUP" "$ENV_FILE"; rm -f "$BACKUP"
systemctl restart rider-api || true
exit 1
