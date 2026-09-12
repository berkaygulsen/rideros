#!/usr/bin/env bash
# First-time (and repeatable) install of Rider OS on the VPS.
# Run as root on the server after deploy/upload.sh has copied the files:
#   /opt/rider-os/setup.sh
#
# Safe to re-run: it keeps existing secrets and only fills in what is missing.
set -euo pipefail

API_HOST=api.45-141-150-60.sslip.io
LK_HOST=lk.45-141-150-60.sslip.io
ENV_FILE=/etc/rider-os/api.env
DIR=/opt/rider-os

echo "==> packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3-certbot-nginx >/dev/null

echo "==> service user"
id -u rideros >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin rideros
# Postgres tooling looks up the passwd home directory (not $HOME) when setting
# up TLS; point it at the systemd state directory so the lookup can succeed.
install -d -m 750 -o rideros -g rideros /var/lib/rider-os
usermod -d /var/lib/rider-os rideros

echo "==> config"
install -d -m 750 -o root -g rideros /etc/rider-os
if [ ! -f "$ENV_FILE" ]; then
  install -m 640 -o root -g rideros "$DIR/api.env.template" "$ENV_FILE"
fi

# LiveKit credentials: generated here, never in git. Reused on re-runs.
if ! grep -q '^LIVEKIT_API_KEY=.\+' "$ENV_FILE"; then
  KEY="rideros$(openssl rand -hex 6)"
  SECRET="$(openssl rand -base64 36 | tr -d '\n/+=' | head -c 48)"
  sed -i "s|^LIVEKIT_API_KEY=.*|LIVEKIT_API_KEY=${KEY}|" "$ENV_FILE"
  sed -i "s|^LIVEKIT_API_SECRET=.*|LIVEKIT_API_SECRET=${SECRET}|" "$ENV_FILE"
fi
KEY=$(grep '^LIVEKIT_API_KEY=' "$ENV_FILE" | cut -d= -f2-)
SECRET=$(grep '^LIVEKIT_API_SECRET=' "$ENV_FILE" | cut -d= -f2-)

# livekit.yaml is the versioned config plus a generated keys section.
install -d -m 750 "$DIR"
{
  cat "$DIR/livekit.yaml"
  echo "keys:"
  echo "  ${KEY}: ${SECRET}"
} > "$DIR/livekit.runtime.yaml.new"
chmod 600 "$DIR/livekit.runtime.yaml.new"
LK_CONFIG_CHANGED=0
if ! cmp -s "$DIR/livekit.runtime.yaml.new" "$DIR/livekit.runtime.yaml" 2>/dev/null; then
  LK_CONFIG_CHANGED=1
fi
mv "$DIR/livekit.runtime.yaml.new" "$DIR/livekit.runtime.yaml"

echo "==> containers (livekit, redis)"
cd "$DIR"
docker compose up -d
# A bind-mounted config change does not recreate the container by itself.
if [ "$LK_CONFIG_CHANGED" = 1 ]; then
  docker compose restart livekit
fi
docker compose ps --format "  {{.Name}} {{.Status}}"

echo "==> api service"
install -m 755 -o root -g root "$DIR/rider-api" /usr/local/bin/rider-api
install -m 644 "$DIR/rider-api.service" /etc/systemd/system/rider-api.service
install -m 755 "$DIR/set-database-url.sh" /usr/local/bin/rider-os-set-db
systemctl daemon-reload
systemctl enable rider-api >/dev/null

echo "==> nginx + tls"
CERT_DIR="/etc/letsencrypt/live/$API_HOST"
if [ ! -d "$CERT_DIR" ]; then
  # Bootstrap: serve HTTP only, get the certificate, then install the real vhost.
  install -m 644 "$DIR/nginx-rider-os-http.conf" /etc/nginx/sites-available/rider-os
  ln -sf /etc/nginx/sites-available/rider-os /etc/nginx/sites-enabled/rider-os
  nginx -t
  systemctl reload nginx
  # certonly leaves the vhost alone (unlike `certbot --nginx`), so re-running
  # this script can never drop the TLS configuration. No account email: none
  # of the user's data goes to Let's Encrypt.
  certbot certonly --nginx -d "$API_HOST" -d "$LK_HOST" \
    --agree-tos --register-unsafely-without-email --non-interactive \
    --deploy-hook "systemctl reload nginx"
fi

install -m 644 "$DIR/nginx-rider-os.conf" /etc/nginx/sites-available/rider-os
ln -sf /etc/nginx/sites-available/rider-os /etc/nginx/sites-enabled/rider-os
nginx -t
systemctl reload nginx

if grep -q '^DATABASE_URL=.\+' "$ENV_FILE"; then
  systemctl restart rider-api
  echo "==> rider-api restarted"
else
  echo
  echo "DATABASE_URL is still empty, so rider-api was not started."
  echo "Run:  rider-os-set-db     (paste the Supabase session pooler URL)"
fi

echo
echo "Done. https://$API_HOST/healthz  |  wss://$LK_HOST"
