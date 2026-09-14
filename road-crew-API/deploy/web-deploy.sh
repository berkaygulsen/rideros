#!/usr/bin/env bash
# Builds the static site and publishes it.
#
#   ./deploy/web-deploy.sh [web-domain] [api-base] [ssh-target]
#
# Pages are authored once per language — Turkish at the root, English under en/ —
# with a shared header and footer, so a new domain is a one-argument change:
#   ./deploy/web-deploy.sh rideros.com.tr https://api.rideros.com.tr
#
# WEB_ALIASES holds the names that only redirect here, space separated:
#   WEB_ALIASES=www.rideros.com.tr ./deploy/web-deploy.sh rideros.com.tr ...
#
# CONTROLLER / CONTROLLER_ADDRESS name the data controller in the legal pages.
# KVKK wants a real, identifiable person or company there, so set them once the
# legal entity exists:
#   CONTROLLER="Örnek Yazılım Ltd. Şti." CONTROLLER_ADDRESS="Adres: ..." ...
set -euo pipefail

WEB_DOMAIN="${1:-web.45-141-150-60.sslip.io}"
API_BASE="${2:-https://api.45-141-150-60.sslip.io}"
HOST="${3:-root@45.141.150.60}"
WEB_ALIASES="${WEB_ALIASES:-}"
ALL_NAMES="$WEB_DOMAIN${WEB_ALIASES:+ $WEB_ALIASES}"
CONTROLLER="${CONTROLLER:-Rider OS}"
CONTROLLER_ADDRESS="${CONTROLLER_ADDRESS:-}"

cd "$(dirname "$0")/.."
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

python3 deploy/web-build.py "$OUT/site" "$WEB_DOMAIN" "$API_BASE" "$CONTROLLER" "$CONTROLLER_ADDRESS"

if [ "$CONTROLLER" = "Rider OS" ]; then
  echo "==> CONTROLLER not set: the legal pages name 'Rider OS' rather than a legal entity"
fi

# Universal links. Without these files an invite link opens this site instead
# of the app. Apple's needs nothing but the team id, which is already fixed;
# Android's needs the release signing fingerprint, which only the Play Console
# and `eas credentials` know, so it is published only once you pass it in:
#   ANDROID_CERT_SHA256=AA:BB:... ./deploy/web-deploy.sh rideros.com.tr
mkdir -p "$OUT/site/.well-known"
cp deploy/web/.well-known/apple-app-site-association "$OUT/site/.well-known/"
if [ -n "${ANDROID_CERT_SHA256:-}" ]; then
  sed "s/__ANDROID_CERT_SHA256__/$ANDROID_CERT_SHA256/" \
    deploy/web/.well-known/assetlinks.json.template > "$OUT/site/.well-known/assetlinks.json"
else
  echo "==> ANDROID_CERT_SHA256 not set: Android app links stay unverified"
fi

# Ship the tree in one go and swap it in, so the site is never half-updated and
# a page deleted here disappears there. The previous build is kept one round as
# .old, which is the fastest rollback there is.
# --no-mac-metadata: macOS would otherwise ship ._ xattr files the server warns about.
tar -C "$OUT/site" --no-mac-metadata -czf "$OUT/site.tgz" . 2>/dev/null \
  || tar -C "$OUT/site" -czf "$OUT/site.tgz" .
scp -q "$OUT/site.tgz" "$HOST:/tmp/rider-os-site.tgz"
ssh "$HOST" bash -s <<'EOSSH'
set -euo pipefail
rm -rf /var/www/rider-os.new
install -d -m 755 /var/www/rider-os.new
tar -C /var/www/rider-os.new -xzf /tmp/rider-os-site.tgz
rm -f /tmp/rider-os-site.tgz
rm -rf /var/www/rider-os.old
[ -d /var/www/rider-os ] && mv /var/www/rider-os /var/www/rider-os.old
mv /var/www/rider-os.new /var/www/rider-os
chmod -R a+rX /var/www/rider-os
EOSSH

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
  # No certificate yet: serve plain HTTP so the challenge can be answered.
  install -m 644 /opt/rider-os/nginx-rider-os-web-bootstrap.conf /etc/nginx/sites-available/rider-os-web
  ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
  nginx -t && systemctl reload nginx
fi

# Run on every deploy, because the set of names can grow: --cert-name keeps the
# lineage named after the canonical host however the aliases change, --expand
# lets a new alias join a certificate that already exists, and
# --keep-until-expiring makes the whole thing a no-op when nothing changed.
args=(-d "$WEB_DOMAIN")
for alias in $WEB_ALIASES; do args+=(-d "$alias"); done
certbot certonly --webroot -w /var/www/html "${args[@]}" \
  --cert-name "$WEB_DOMAIN" --expand --keep-until-expiring \
  --agree-tos --register-unsafely-without-email --non-interactive \
  --deploy-hook "systemctl reload nginx"
install -m 644 /opt/rider-os/nginx-rider-os-web.conf /etc/nginx/sites-available/rider-os-web
ln -sf /etc/nginx/sites-available/rider-os-web /etc/nginx/sites-enabled/rider-os-web
nginx -t
systemctl reload nginx
EOSSH

echo "==> https://$WEB_DOMAIN"
