#!/usr/bin/env bash
# Builds the static site and publishes it.
#
#   ./deploy/web-deploy.sh [web-domain] [api-base] [ssh-target]
#
# Pages are written once with placeholders and a shared header/footer, so a new
# domain is a one-argument change: ./deploy/web-deploy.sh rideros.com.tr
#
# WEB_ALIASES holds the names that only redirect here, space separated:
#   WEB_ALIASES=www.rideros.com.tr ./deploy/web-deploy.sh rideros.com.tr ...
set -euo pipefail

WEB_DOMAIN="${1:-web.45-141-150-60.sslip.io}"
API_BASE="${2:-https://api.45-141-150-60.sslip.io}"
HOST="${3:-root@45.141.150.60}"
WEB_ALIASES="${WEB_ALIASES:-}"
ALL_NAMES="$WEB_DOMAIN${WEB_ALIASES:+ $WEB_ALIASES}"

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

# Universal links. Without these files an invite link opens this site instead
# of the app. Apple's needs nothing but the team id, which is already fixed;
# Android's needs the release signing fingerprint, which only the Play Console
# and `eas credentials` know, so it is published only once you pass it in:
#   ANDROID_CERT_SHA256=AA:BB:... ./deploy/web-deploy.sh rideros.com.tr
mkdir -p "$OUT/.well-known"
cp "$SRC/.well-known/apple-app-site-association" "$OUT/.well-known/"
if [ -n "${ANDROID_CERT_SHA256:-}" ]; then
  sed "s/__ANDROID_CERT_SHA256__/$ANDROID_CERT_SHA256/" \
    "$SRC/.well-known/assetlinks.json.template" > "$OUT/.well-known/assetlinks.json"
else
  echo "==> ANDROID_CERT_SHA256 not set: Android app links stay unverified"
fi

echo "==> built $(ls "$OUT" | wc -l | tr -d ' ') files for $WEB_DOMAIN"
ssh "$HOST" "install -d -m 755 /var/www/rider-os/.well-known"
scp -q "$OUT"/*.* "$HOST:/var/www/rider-os/"
scp -q "$OUT"/.well-known/* "$HOST:/var/www/rider-os/.well-known/"

# nginx vhost, rendered with the same domain.
render() {
  sed -e "s/__DOMAIN__/$WEB_DOMAIN/g" \
      -e "s/__ALL_NAMES__/$ALL_NAMES/g" \
      -e "s/__ALIASES__/$WEB_ALIASES/g" "$1"
}

render deploy/nginx-rider-os-web.conf > "$OUT/site.conf"
if [ -n "$WEB_ALIASES" ]; then
  render deploy/nginx-rider-os-web-alias.conf >> "$OUT/site.conf"
fi
scp -q "$OUT/site.conf" "$HOST:/opt/rider-os/nginx-rider-os-web.conf"

# Two phases, because the TLS vhost cannot load before its certificate exists:
# serve plain HTTP, get the certificate, then install the real vhost.
render deploy/nginx-rider-os-web-bootstrap.conf > "$OUT/bootstrap.conf"
scp -q "$OUT/bootstrap.conf" "$HOST:/opt/rider-os/nginx-rider-os-web-bootstrap.conf"

ssh "$HOST" "WEB_DOMAIN='$WEB_DOMAIN' WEB_ALIASES='$WEB_ALIASES' bash -s" <<'EOSSH'
set -euo pipefail
if [ ! -d "/etc/letsencrypt/live/$WEB_DOMAIN" ]; then
  install -m 644 /opt/rider-os/nginx-rider-os-web-bootstrap.conf /etc/nginx/sites-available/rider-os-web
  ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
  nginx -t && systemctl reload nginx
  args=(-d "$WEB_DOMAIN")
  for alias in $WEB_ALIASES; do args+=(-d "$alias"); done
  certbot certonly --webroot -w /var/www/html "${args[@]}" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --deploy-hook "systemctl reload nginx"
fi
install -m 644 /opt/rider-os/nginx-rider-os-web.conf /etc/nginx/sites-available/rider-os-web
ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
nginx -t
systemctl reload nginx
EOSSH

echo "==> https://$WEB_DOMAIN"
