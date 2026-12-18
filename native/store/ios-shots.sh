#!/bin/sh
# The App Store's screenshots, from the simulator: installs the build (as
# smoke/ios.sh does), has the app run store/ios-shots.js, and pictures each
# screen it stops on, with the status bar the store's pictures have (9:41).
# Usage: store/ios-shots.sh <simulator id> <folder for the pictures>
set -e
cd "$(dirname "$0")/.."
D=$1
OUT=$2
APP=app/src-tauri/gen/apple/build/arm64-sim/Partsong.app
mkdir -p "$OUT"
xcrun simctl bootstatus "$D" -b > /dev/null
xcrun simctl status_bar "$D" override --time "9:41" --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 2>/dev/null || true
xcrun simctl terminate "$D" app.partsong.ios 2>/dev/null || true
xcrun simctl uninstall "$D" app.partsong.ios 2>/dev/null || true
xcrun simctl install "$D" "$APP"
SIMCTL_CHILD_PARTSONG_THREADS=6 SIMCTL_CHILD_PARTSONG_DRIVE="$PWD/store/ios-shots.js" xcrun simctl launch "$D" app.partsong.ios > /dev/null
LOG="$(xcrun simctl get_app_container "$D" app.partsong.ios data)/Library/Application Support/app.partsong.ios/prototype.log"
SEEN=0
for i in $(seq 1 600); do
  sleep 0.5
  N=$(grep -c "shot: " "$LOG" 2>/dev/null || true)
  if [ "${N:-0}" -gt "$SEEN" ]; then
    SEEN=$N
    NAME=$(grep "shot: " "$LOG" | tail -1 | sed 's/.*shot: //')
    sleep 1
    xcrun simctl io "$D" screenshot "$OUT/$NAME.png" > /dev/null 2>&1
    echo "pictured $NAME"
  fi
  grep -qE "shots: done|SHOTS FAILED" "$LOG" 2>/dev/null && break
done
xcrun simctl terminate "$D" app.partsong.ios 2>/dev/null || true
grep -E "SHOTS FAILED|PAGE " "$LOG" && exit 1
grep -q "shots: done" "$LOG" || { echo "no end within 5 minutes"; exit 1; }
