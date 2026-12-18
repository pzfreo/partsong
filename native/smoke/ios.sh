#!/bin/sh
# The iPhone app in the simulator: installs the build, has it run smoke/drive.js
# in its page, and passes if the log ends "ux: done" with the build's name.
# Usage: smoke/ios.sh <build name> [simulator id, default: the booted one]
set -e
cd "$(dirname "$0")/.."
NAME=$1
D=${2:-booted}
APP=app/src-tauri/gen/apple/build/arm64-sim/Partsong.app
xcrun simctl list devices booted | grep -q Booted || { echo "ios: no simulator is booted (xcrun simctl boot <device>)"; exit 1; }
xcrun simctl terminate "$D" app.partsong.ios 2>/dev/null || true
xcrun simctl uninstall "$D" app.partsong.ios 2>/dev/null || true
xcrun simctl install "$D" "$APP"
SIMCTL_CHILD_PARTSONG_THREADS=6 SIMCTL_CHILD_PARTSONG_DRIVE="$PWD/smoke/drive.js" xcrun simctl launch "$D" app.partsong.ios >/dev/null
LOG="$(xcrun simctl get_app_container "$D" app.partsong.ios data)/Library/Application Support/app.partsong.ios/prototype.log"
for i in $(seq 1 60); do
  sleep 5
  grep -qE "ux: done|UX FAILED" "$LOG" 2>/dev/null && break
done
xcrun simctl terminate "$D" app.partsong.ios 2>/dev/null || true
grep -E "ux:|UX FAILED|PAGE " "$LOG" | cut -c1-240
grep -q "UX FAILED\|PAGE ERROR" "$LOG" && { echo "ios: FAILED"; exit 1; }
grep -q "ux: done" "$LOG" || { echo "ios: FAILED (no end within 5 minutes)"; exit 1; }
case $NAME in *[!0-9]*) SHOWN=$NAME ;; *) SHOWN=v$NAME ;; esac # (a release, built from main, is shown as the site's is: v477)
grep -q "ux: version \"$SHOWN · iPhone app\"" "$LOG" || { echo "ios: FAILED (not build $NAME)"; exit 1; }
echo "ios: passed ($NAME)"
