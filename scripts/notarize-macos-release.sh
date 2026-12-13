#!/usr/bin/env bash
set -euo pipefail

APP_PATH="${1:?Usage: notarize-macos-release.sh <AppBundlePath> <OutDmgPath> [FeedJsonPath]}"
DMG_PATH="${2:?Usage: notarize-macos-release.sh <AppBundlePath> <OutDmgPath> [FeedJsonPath]}"
FEED_PATH="${3:-$(dirname "$DMG_PATH")/latest-darwin.json}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENTITLEMENTS="${ECHO_MAC_ENTITLEMENTS:-$SCRIPT_DIR/macos/entitlements.mac.plist}"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "notarize-macos-release.sh must run on macOS (Darwin)" >&2
  exit 1
fi
if [[ ! -d "$APP_PATH" ]]; then
  echo "App bundle not found: $APP_PATH" >&2
  exit 1
fi
if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning | awk '/Developer ID Application:/ && !found { print $2; found=1 }')"
fi
if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
  echo "APPLE_SIGNING_IDENTITY env var is required" >&2
  exit 1
fi

echo "[1/5] Codesigning $APP_PATH (Hardened Runtime)..."
while IFS= read -r -d '' binary; do
  if file -b "$binary" | grep -q 'Mach-O'; then
    codesign --force --options runtime --timestamp --entitlements "$ENTITLEMENTS" \
      --sign "$APPLE_SIGNING_IDENTITY" "$binary"
  fi
done < <(find "$APP_PATH/Contents/Resources" -type f -print0)
codesign --deep --force --options runtime --timestamp \
  --entitlements "$ENTITLEMENTS" \
  --sign "$APPLE_SIGNING_IDENTITY" \
  "$APP_PATH"
codesign --verify --deep --strict "$APP_PATH"

echo "[2/5] Creating DMG at $DMG_PATH..."
mkdir -p "$(dirname "$DMG_PATH")"
rm -f "$DMG_PATH"
hdiutil create -volname "$(basename "$APP_PATH" .app)" \
  -srcfolder "$APP_PATH" -ov -format UDZO "$DMG_PATH"
codesign --force --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$DMG_PATH"

if [[ -n "${APPLE_NOTARY_PROFILE:-}" ]]; then
  echo "[3/5] Submitting to Apple Notary service (profile: $APPLE_NOTARY_PROFILE)..."
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
elif [[ -n "${APPLE_API_KEY:-}" && -n "${APPLE_API_KEY_ID:-}" && -n "${APPLE_API_ISSUER:-}" ]]; then
  key_file="$(mktemp)"
  trap 'rm -f -- "$key_file"' EXIT
  printf '%s' "$APPLE_API_KEY" > "$key_file"
  xcrun notarytool submit "$DMG_PATH" --key "$key_file" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait
elif [[ -n "${APPLE_ID:-}" && -n "${APPLE_APP_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  echo "[3/5] Submitting to Apple Notary service (Apple ID)..."
  xcrun notarytool submit "$DMG_PATH" \
    --apple-id "$APPLE_ID" \
    --password "$APPLE_APP_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" \
    --wait
else
  echo "Missing Apple notarization credentials (APPLE_NOTARY_PROFILE or APPLE_ID/APPLE_APP_PASSWORD/APPLE_TEAM_ID)" >&2
  exit 1
fi

echo "[4/5] Stapling & assessing Gatekeeper ticket..."
xcrun stapler staple "$DMG_PATH"
xcrun stapler validate "$DMG_PATH"
xcrun stapler staple "$APP_PATH"
xcrun stapler validate "$APP_PATH"
spctl --assess -vv --type open --context context:primary-signature "$DMG_PATH"

echo "[5/5] Writing macOS updater feed to $FEED_PATH..."
SHA256="$(shasum -a 256 "$DMG_PATH" | awk '{print $1}')"
SIZE_BYTES="$(stat -f%z "$DMG_PATH")"
cat > "$FEED_PATH" <<EOF
{
  "version": "${ECHO_APP_VERSION:-0.3.0}",
  "platform": "darwin",
  "arch": "$(uname -m)",
  "zeroElectron": true,
  "releaseDate": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "dmgFile": "$(basename "$DMG_PATH")",
  "sha256": "$SHA256",
  "sizeBytes": $SIZE_BYTES
}
EOF
echo "macOS release notarized and stapled: $DMG_PATH"
