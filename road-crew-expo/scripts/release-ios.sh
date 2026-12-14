#!/usr/bin/env bash
#
# Builds an App Store binary on this Mac and uploads it to App Store Connect.
# No EAS: no build queue, no submission queue, no credentials held elsewhere.
#
#   ./scripts/release-ios.sh              # bump, build, upload
#   ./scripts/release-ios.sh --no-upload  # build only, leave the .ipa in build/
#   ./scripts/release-ios.sh --keep-build-number
#
# One App Store Connect API key does both halves of the job: xcodebuild uses it
# to fetch or create the distribution certificate and the two provisioning
# profiles (the app and the Live Activity widget), and altool uses it to
# upload. That is why moving off EAS costs one key and nothing else.
#
#   ASC_KEY_ID      the key's ten-character id
#   ASC_ISSUER_ID   the issuer uuid shown above the key list
#   ASC_KEY_PATH    the .p8 file (default: ~/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8)
#
set -euo pipefail

# CocoaPods normalises paths as Unicode and dies on a non-UTF-8 locale, which
# is what a plain non-interactive shell hands it.
export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

cd "$(dirname "$0")/.."
ROOT="$PWD"
BUILD_DIR="$ROOT/build"
ARCHIVE="$BUILD_DIR/RiderOS.xcarchive"
SCHEME=RiderOS

UPLOAD=1
BUMP=1
for arg in "$@"; do
  case "$arg" in
    --no-upload) UPLOAD=0 ;;
    --keep-build-number) BUMP=0 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

KEY_ID="${ASC_KEY_ID:-}"
ISSUER_ID="${ASC_ISSUER_ID:-}"
KEY_PATH="${ASC_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_${KEY_ID}.p8}"

if [ -z "$KEY_ID" ] || [ -z "$ISSUER_ID" ] || [ ! -f "$KEY_PATH" ]; then
  cat >&2 <<'MSG'
Missing the App Store Connect API key.

Create one at App Store Connect -> Users and Access -> Integrations ->
App Store Connect API, role App Manager. Apple lets you download the .p8
exactly once, so keep it outside this repository.

  mkdir -p ~/.appstoreconnect/private_keys
  mv ~/Downloads/AuthKey_XXXXXXXXXX.p8 ~/.appstoreconnect/private_keys/
  export ASC_KEY_ID=XXXXXXXXXX
  export ASC_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx

Then run this script again.
MSG
  exit 1
fi

# The build number is bumped before the archive, not after: a failed build has
# already been seen by Apple's provisioning service, and a number that is not
# reused is cheaper than a rejected upload.
if [ "$BUMP" = 1 ]; then
  node -e '
    const fs = require("node:fs");
    const p = "app.json";
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    const next = String(Number(d.expo.ios.buildNumber ?? 0) + 1);
    d.expo.ios.buildNumber = next;
    d.expo.android = d.expo.android ?? {};
    d.expo.android.versionCode = Number(next);
    fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
    console.log("==> build number " + next);
  '
fi
VERSION=$(node -p 'require("./app.json").expo.version')
BUILD_NUMBER=$(node -p 'require("./app.json").expo.ios.buildNumber')

echo "==> prebuild (app.json -> Info.plist, entitlements, Podfile)"
# --clean because a release must not inherit yesterday's native state; it also
# runs pod install for us.
npx expo prebuild --platform ios --clean

echo "==> archive $VERSION ($BUILD_NUMBER)"
rm -rf "$ARCHIVE"
xcodebuild archive \
  -workspace "ios/$SCHEME.xcworkspace" \
  -scheme "$SCHEME" \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_PATH" \
  -authenticationKeyID "$KEY_ID" \
  -authenticationKeyIssuerID "$ISSUER_ID" \
  | tail -20

echo "==> export .ipa"
rm -rf "$BUILD_DIR/export"
xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist scripts/ExportOptions.plist \
  -exportPath "$BUILD_DIR/export" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_PATH" \
  -authenticationKeyID "$KEY_ID" \
  -authenticationKeyIssuerID "$ISSUER_ID" \
  | tail -10

IPA=$(find "$BUILD_DIR/export" -name '*.ipa' | head -1)
[ -n "$IPA" ] || { echo "no .ipa was exported" >&2; exit 1; }
echo "==> $IPA"

if [ "$UPLOAD" = 0 ]; then
  echo "==> --no-upload: stopping here"
  exit 0
fi

# altool reads the key from a fixed directory rather than a path argument.
export API_PRIVATE_KEYS_DIR="$(dirname "$KEY_PATH")"

echo "==> validate"
xcrun altool --validate-app -f "$IPA" -t ios \
  --apiKey "$KEY_ID" --apiIssuer "$ISSUER_ID"

echo "==> upload"
xcrun altool --upload-app -f "$IPA" -t ios \
  --apiKey "$KEY_ID" --apiIssuer "$ISSUER_ID"

cat <<MSG

==> uploaded $VERSION ($BUILD_NUMBER)

Apple processes the build for a few minutes before it appears under
TestFlight. Internal testers can install it as soon as it does; an external
group still needs Beta App Review.
MSG
