#!/bin/sh
# Build YOHALIO, sign it ad-hoc for this Mac only, and install it into /Applications.
# Data lives in ~/Library/Application Support/YOHALIO and is kept across reinstalls.
set -eu
cd "$(dirname "$0")/.."
npm run pack
codesign --force --deep --sign - release/mac-arm64/YOHALIO.app
codesign --verify --deep --strict release/mac-arm64/YOHALIO.app
osascript -e 'tell application "YOHALIO" to quit' >/dev/null 2>&1 || true
ditto release/mac-arm64/YOHALIO.app /Applications/YOHALIO.app
open -a /Applications/YOHALIO.app
echo "Installed /Applications/YOHALIO.app"
