#!/usr/bin/env bash
# Builds the API for Linux and copies it plus the deploy files to the server.
#   ./deploy/upload.sh [user@host]
# Then, on the server: /opt/rider-os/setup.sh
set -euo pipefail
HOST="${1:-root@45.141.150.60}"
cd "$(dirname "$0")/.."

echo "==> build"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o /tmp/rider-api ./cmd/api

echo "==> upload"
ssh "$HOST" 'install -d -m 750 /opt/rider-os'
scp -q /tmp/rider-api \
  deploy/docker-compose.yml deploy/livekit.yaml deploy/rider-api.service \
  deploy/nginx-rider-os.conf deploy/nginx-rider-os-http.conf \
  deploy/api.env.template deploy/setup.sh \
  deploy/set-database-url.sh "$HOST:/opt/rider-os/"
ssh "$HOST" 'chmod +x /opt/rider-os/setup.sh /opt/rider-os/set-database-url.sh'

echo "==> done. On the server: /opt/rider-os/setup.sh"
