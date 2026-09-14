#!/usr/bin/env bash
# Product docs are written in the API repo (road-crew-API/.docs) and copied
# here so the mobile repo stands alone. Run after editing them there.
set -euo pipefail
src="${1:-../road-crew-API/.docs}"
dest="$(cd "$(dirname "$0")/.." && pwd)/.docs"
for f in PRD.md API.md DEV_PLAN_FRONTEND.md FEATURES.md LAUNCH.md; do
  cp "$src/$f" "$dest/$f"
done
echo "Synced $src -> $dest"
