#!/bin/sh
# Builds the Mac's desktop widgets into native/bin: AtelierWidgets.appex (for the app's Contents/PlugIns) and
# atelier-widgets-reload (for Contents/MacOS), for Apple silicon and Intel. macOS only takes widgets from a signed app,
# so this is part of `package:mac`, not of ordinary builds:
#
#   ATELIER_SIGN_IDENTITY="Developer ID Application: …" native/widgets-macos/build.sh
#
# Needs Xcode and xcodegen (brew install xcodegen). ATELIER_BUNDLE and ATELIER_GROUP make a copy for trying things out
# that has nothing to do with the installed app.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
out="$repo/native/bin"
bundle="${ATELIER_BUNDLE:-dev.atelier.app}"
group="${ATELIER_GROUP:-WG7XM5NA8P.dev.atelier}"
version="$(sed -n 's/^ *"version": "\([0-9.]*\).*/\1/p' "$repo/apps/desktop/package.json" | head -1)"
build="$here/.build"

cd "$here"
xcodegen generate --quiet
xcodebuild -quiet -project AtelierWidgets.xcodeproj -scheme Widgets -configuration Release -derivedDataPath "$build" \
  -jobs 4 COMPILER_INDEX_STORE_ENABLE=NO ATELIER_BUNDLE="$bundle" ATELIER_GROUP="$group" ATELIER_VERSION="$version" build
mkdir -p "$out"
rm -rf "$out/AtelierWidgets.appex"
cp -R "$build/Build/Products/Release/AtelierWidgets.appex" "$out/"
cp "$build/Build/Products/Release/atelier-widgets-reload" "$out/"
sed "s/WG7XM5NA8P.dev.atelier/$group/" Extension/Extension.entitlements > "$build/entitlements.plist"
identity="${ATELIER_SIGN_IDENTITY:--}"
stamp="--timestamp"; [ "$identity" = "-" ] && stamp="--timestamp=none"
codesign --force --options runtime $stamp --entitlements "$build/entitlements.plist" --sign "$identity" "$out/AtelierWidgets.appex"
sed "s/WG7XM5NA8P.dev.atelier/$group/" Reload/Reload.entitlements > "$build/reload.plist"
codesign --force --options runtime $stamp --entitlements "$build/reload.plist" --identifier "$bundle.reload" --sign "$identity" "$out/atelier-widgets-reload"
echo "built $out/AtelierWidgets.appex ($version, $(lipo -archs "$out/AtelierWidgets.appex/Contents/MacOS/AtelierWidgets"))"
