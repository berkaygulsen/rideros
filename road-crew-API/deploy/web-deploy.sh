#!/usr/bin/env bash
# Builds the static site and publishes it.
#
#   ./deploy/web-deploy.sh [web-domain] [api-base] [ssh-target]
#
# Pages are written once with placeholders and a shared header/footer, so a new
# domain is a one-argument change: ./deploy/web-deploy.sh rideros.com
set -euo pipefail

WEB_DOMAIN="${1:-web.45-141-150-60.sslip.io}"
API_BASE="${2:-https://api.45-141-150-60.sslip.io}"
HOST="${3:-root@45.141.150.60}"

cd "$(dirname "$0")/.."
SRC=deploy/web
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

header=$(cat "$SRC/_header.html")
footer=$(cat "$SRC/_footer.html")

for page in "$SRC"/*.html; do
  name=$(basename "$page")
  case "$name" in _*) continue ;; esac
  python3 - "$page" "$OUT/$name" "$WEB_DOMAIN" "$API_BASE" <<'PY'
import sys, pathlib
src, dst, domain, api = sys.argv[1:5]
header = pathlib.Path(src).parent.joinpath('_header.html').read_text()
footer = pathlib.Path(src).parent.joinpath('_footer.html').read_text()
html = pathlib.Path(src).read_text()
html = html.replace('<!--HEADER-->', header).replace('<!--FOOTER-->', footer)
html = html.replace('__DOMAIN__', domain).replace('__API_BASE__', api)
pathlib.Path(dst).write_text(html)
PY
done
cp "$SRC/style.css" "$SRC/lang.js" "$SRC/mark.svg" "$OUT/"

echo "==> built $(ls "$OUT" | wc -l | tr -d ' ') files for $WEB_DOMAIN"
ssh "$HOST" "install -d -m 755 /var/www/rider-os"
scp -q "$OUT"/* "$HOST:/var/www/rider-os/"

# nginx vhost, rendered with the same domain.
sed "s/__DOMAIN__/$WEB_DOMAIN/g" deploy/nginx-rider-os-web.conf > "$OUT/site.conf"
scp -q "$OUT/site.conf" "$HOST:/opt/rider-os/nginx-rider-os-web.conf"

# Two phases, because the TLS vhost cannot load before its certificate exists:
# serve plain HTTP, get the certificate, then install the real vhost.
sed "s/__DOMAIN__/$WEB_DOMAIN/g" deploy/nginx-rider-os-web-bootstrap.conf > "$OUT/bootstrap.conf"
scp -q "$OUT/bootstrap.conf" "$HOST:/opt/rider-os/nginx-rider-os-web-bootstrap.conf"

ssh "$HOST" "WEB_DOMAIN='$WEB_DOMAIN' bash -s" <<'EOSSH'
set -euo pipefail
if [ ! -d "/etc/letsencrypt/live/$WEB_DOMAIN" ]; then
  install -m 644 /opt/rider-os/nginx-rider-os-web-bootstrap.conf /etc/nginx/sites-available/rider-os-web
  ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
  nginx -t && systemctl reload nginx
  certbot certonly --nginx -d "$WEB_DOMAIN" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --deploy-hook "systemctl reload nginx"
fi
install -m 644 /opt/rider-os/nginx-rider-os-web.conf /etc/nginx/sites-available/rider-os-web
ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
nginx -t
systemctl reload nginx
EOSSH

echo "==> https://$WEB_DOMAIN"
