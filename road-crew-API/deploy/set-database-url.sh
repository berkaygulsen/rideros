#!/usr/bin/env bash
# Sets DATABASE_URL in /etc/rider-os/api.env without it appearing on screen or
# in the shell history. The URL is tested with a single connection attempt
# before anything is written, so a wrong password never reaches the service
# (repeated restarts used to trip Supabase's authentication circuit breaker).
# Get the value from Supabase: Connect -> Session pooler (port 5432).
set -euo pipefail
ENV_FILE=/etc/rider-os/api.env
TMP_ENV=$(mktemp); chmod 600 "$TMP_ENV"
trap 'rm -f "$TMP_ENV"' EXIT

read -r -s -p "Supabase session pooler URL: " url
echo
url="$(printf '%s' "$url" | tr -d '[:space:]')"

fail() { echo "HATA: $1" >&2; exit 1; }

[ -n "$url" ] || fail "bos deger, hicbir sey degismedi"
case "$url" in
  postgres://*|postgresql://*) ;;
  *) fail "postgres URL'sine benzemiyor" ;;
esac
occurrences=$(printf '%s' "$url" | grep -o 'postgres\(ql\)\?://' | wc -l | tr -d ' ')
[ "$occurrences" = "1" ] || fail "URL birden fazla kez yapistirilmis ($occurrences adet). Tek bir URL yapistir."
case "$url" in
  *'['*|*']'*) fail "koseli parantez var: [YOUR-PASSWORD] kismini gercek sifreyle degistir" ;;
esac
case "$url" in
  *:6543/*) fail "bu transaction pooler; session pooler (5432) kullan" ;;
esac

# One connection attempt with the candidate URL, service untouched.
python3 - "$ENV_FILE" "$url" > "$TMP_ENV" <<'PY'
import sys
path, url = sys.argv[1], sys.argv[2]
for line in open(path).read().splitlines():
    print(f"DATABASE_URL={url}" if line.startswith("DATABASE_URL=") else line)
PY

echo "Baglanti deneniyor..."
if ! ( set -a; . "$TMP_ENV"; set +a; /usr/local/bin/rider-api --check-db ); then
  echo >&2
  echo "Baglanti kurulamadi; /etc/rider-os/api.env degismedi." >&2
  echo "Sifre yanlissa Supabase panelinden sifirla. 'too many authentication failures'" >&2
  echo "yaziyorsa havuz gecici olarak blokluyor: 15-30 dakika bekleyip tekrar dene." >&2
  exit 1
fi

install -m 640 -o root -g rideros "$TMP_ENV" "$ENV_FILE"
systemctl restart rider-api
for _ in $(seq 1 20); do
  sleep 1
  if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    echo "API ayakta."
    curl -sS --max-time 3 http://127.0.0.1:8080/readyz && echo
    exit 0
  fi
done

echo "Baglanti calisiyor ama servis saglikli degil:" >&2
journalctl -u rider-api -n 20 --no-pager -o cat 2>/dev/null | grep -o '"err":"[^"]*"' | tail -3 >&2
exit 1
