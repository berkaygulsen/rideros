#!/usr/bin/env bash
# Serves the API and LiveKit under a second hostname pair.
#
#   ./deploy/api-domain.sh api.rideros.com.tr lk.rideros.com.tr
#
# The sslip.io vhost stays installed and keeps answering, because builds
# already in TestFlight have those hostnames compiled in. Adding a name never
# takes one away.
set -euo pipefail

API_HOST="${1:?usage: api-domain.sh <api-host> <lk-host> [ssh-target]}"
LK_HOST="${2:?usage: api-domain.sh <api-host> <lk-host> [ssh-target]}"
HOST="${3:-root@45.141.150.60}"

cd "$(dirname "$0")/.."

# nginx needs a shared-memory zone name and a file name; both must differ from
# the sslip vhost's, so derive them from the hostname.
SLUG=$(printf '%s' "$API_HOST" | tr -c 'A-Za-z0-9' '-' | sed 's/-\{1,\}/-/g; s/^-//; s/-$//')
CACHE=$(printf '%s' "$API_HOST" | tr -cd 'A-Za-z0-9')

OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

render() {
  sed -e "s/__API_HOST__/$API_HOST/g" \
      -e "s/__LK_HOST__/$LK_HOST/g" \
      -e "s/__CERT_NAME__/$API_HOST/g" \
      -e "s/__CACHE__/$CACHE/g" "$1"
}

render deploy/nginx-rider-os-hosts.conf > "$OUT/hosts.conf"
render deploy/nginx-rider-os-hosts-bootstrap.conf > "$OUT/bootstrap.conf"

scp -q "$OUT/hosts.conf" "$HOST:/opt/rider-os/nginx-rider-os-$SLUG.conf"
# $connection_upgrade is defined once, globally; the vhosts only use it.
scp -q deploy/nginx-upgrade-map.conf "$HOST:/etc/nginx/conf.d/rider-os-upgrade.conf"
scp -q "$OUT/bootstrap.conf" "$HOST:/opt/rider-os/nginx-rider-os-$SLUG-bootstrap.conf"

ssh "$HOST" "API_HOST='$API_HOST' LK_HOST='$LK_HOST' SLUG='$SLUG' bash -s" <<'EOSSH'
set -euo pipefail

# The public names must already point here, or the ACME challenge fails.
for name in "$API_HOST" "$LK_HOST"; do
  got=$(getent hosts "$name" | awk '{print $1; exit}')
  mine=$(hostname -I | awk '{print $1}')
  if [ "$got" != "$mine" ]; then
    echo "!! $name resolves to '${got:-nothing}', not $mine — DNS has not propagated yet" >&2
    exit 1
  fi
done

if [ ! -d "/etc/letsencrypt/live/$API_HOST" ]; then
  # Two phases, because the TLS vhost cannot load before its certificate
  # exists: answer the challenge over plain HTTP first.
  install -m 644 "/opt/rider-os/nginx-rider-os-$SLUG-bootstrap.conf" "/etc/nginx/sites-available/rider-os-$SLUG"
  ln -sf "/etc/nginx/sites-available/rider-os-$SLUG" "/etc/nginx/sites-enabled/rider-os-$SLUG"
  nginx -t && systemctl reload nginx

  # certonly, never --nginx: the TLS blocks are ours and must stay ours.
  certbot certonly --webroot -w /var/www/html -d "$API_HOST" -d "$LK_HOST" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --deploy-hook "systemctl reload nginx"
fi

install -m 644 "/opt/rider-os/nginx-rider-os-$SLUG.conf" "/etc/nginx/sites-available/rider-os-$SLUG"
ln -sf "/etc/nginx/sites-available/rider-os-$SLUG" "/etc/nginx/sites-enabled/rider-os-$SLUG"
nginx -t
systemctl reload nginx
EOSSH

echo "==> https://$API_HOST  wss://$LK_HOST"
