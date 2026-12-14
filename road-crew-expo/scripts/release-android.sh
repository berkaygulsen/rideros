#!/usr/bin/env bash
#
# Builds an Android APK on EAS (preview profile, production API) and hands it to
# testers through Firebase App Distribution.
#
#   ./scripts/release-android.sh                 # bump, build, distribute
#   ./scripts/release-android.sh path/to/app.apk # skip the build, distribute this file
#
#   FIREBASE_ANDROID_APP_ID  Firebase console -> Project settings -> Your apps
#                            (looks like 1:1234567890:android:abc123...)
#   FIREBASE_GROUPS          tester group aliases, comma separated (default: testers)
#
# One-time: `npx firebase-tools login`.
set -euo pipefail

cd "$(dirname "$0")/.."
APP_ID="${FIREBASE_ANDROID_APP_ID:?set FIREBASE_ANDROID_APP_ID (Firebase -> Project settings -> Your apps)}"
TESTER_GROUPS="${FIREBASE_GROUPS:-testers}"
APK="${1:-}"

if [ -z "$APK" ]; then
  # Same bump as release-ios.sh: one number for both stores.
  node -e '
    const fs = require("node:fs");
    const d = JSON.parse(fs.readFileSync("app.json", "utf8"));
    const next = Number(d.expo.android.versionCode ?? 0) + 1;
    d.expo.android.versionCode = next;
    d.expo.ios.buildNumber = String(next);
    fs.writeFileSync("app.json", JSON.stringify(d, null, 2) + "\n");
    console.log("==> build number " + next);
  '
  echo "==> EAS build (android, preview)"
  URL=$(eas build -p android --profile preview --non-interactive --wait --json \
    | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log(JSON.parse(s)[0].artifacts.buildUrl))')
  mkdir -p build
  APK=build/rider-os.apk
  curl -fsSL "$URL" -o "$APK"
fi

VERSION=$(node -p 'require("./app.json").expo.version')
CODE=$(node -p 'require("./app.json").expo.android.versionCode')
NOTES="$VERSION ($CODE) - $(git log -1 --pretty=%s 2>/dev/null || date +%F)"

echo "==> distribute $APK to $TESTER_GROUPS"
npx -y firebase-tools appdistribution:distribute "$APK" \
  --app "$APP_ID" --groups "$TESTER_GROUPS" --release-notes "$NOTES"
