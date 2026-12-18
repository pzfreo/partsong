#!/bin/sh
# The iPhone app's icons, opaque and square: App Store Connect refuses an icon
# with an alpha channel ("Invalid large app icon", 18 Dec 2026), and iOS rounds
# the corners itself. icon.svg (the site's, with its corners rounded) is drawn
# without its rounding, at each size the generated project's icon set has.
# Needs rsvg-convert (brew install librsvg). Run by build-all.sh; once is enough.
set -e
cd "$(dirname "$0")"
SET=src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset
[ -d "$SET" ] || { echo "no $SET (cargo tauri ios init)"; exit 1; }
T=$(mktemp -d)
sed 's/ rx="96"//' ../../icon.svg > "$T/square.svg"
for f in "$SET"/*.png; do
  n=$(sips -g pixelWidth "$f" | awk '/pixelWidth/ {print $2}')
  rsvg-convert -w "$n" -h "$n" -b "#2b2870" "$T/square.svg" -o "$T/a.png"
  # (through JPEG at full quality, then PNG: the PNG has no alpha channel)
  sips -s format jpeg -s formatOptions 100 "$T/a.png" --out "$T/a.jpg" >/dev/null
  sips -s format png "$T/a.jpg" --out "$f" >/dev/null
done
rm -r "$T"
sips -g hasAlpha "$SET"/AppIcon-512@2x.png | grep -q "hasAlpha: no" || { echo "the icons still have an alpha channel"; exit 1; }
echo "iPhone icons: $(ls "$SET"/*.png | wc -l | tr -d ' ') made opaque"
