#!/usr/bin/env bash
# The tests that need neither the private scores (testdata/) nor the models:
# run before every deploy (.github/workflows/pages.yml), and by hand.
#   scripts/checks.sh          all of them
#   scripts/checks.sh node     the Node ones only (seconds)
# Needs lib/ (scripts/fetch-libs.sh) and Chrome (CHROME=path, where it isn't
# the Mac's). A browser test that fails is tried once more: a slow machine can
# miss a wait. Any that fails twice fails the lot.
set -uo pipefail
cd "$(dirname "$0")/.."
NODE=(flatten help-links loop-position panic-message received-settings spread-gutter tenor-octave unread-pages week-of)
# (name@page: run on that page, not the app's)
BROWSER=(adding-photos app-problem-log@privacy.html choices-move computer-discard copy-retry db-reopen error-kind error-where foreign-error invented-staff
  large-photo low-memory-stored part-shading pdf-retry progress@privacy.html restart-crumbs save-fails share-app sheet-music
  short-part-migrate reader-unstarted)
PORT=${PORT:-8796}
OUT=$(mktemp -d)
failed=()
for t in "${NODE[@]}"; do
  if node "tests/$t.mjs" > "$OUT/$t.txt" 2>&1; then echo "ok    $t"; else echo "FAIL  $t"; tail -20 "$OUT/$t.txt"; failed+=("$t"); fi
done
if [ "${1:-}" != node ]; then
  python3 -m http.server "$PORT" --bind 127.0.0.1 > /dev/null 2>&1 &
  server=$!
  trap 'kill $server 2>/dev/null' EXIT
  sleep 1
  kill -0 $server 2>/dev/null || { echo "port $PORT is in use: PORT=another scripts/checks.sh"; exit 1; }
  mkdir -p shots
  for entry in "${BROWSER[@]}"; do
    t=${entry%@*}; page=index.html; [ "$t" = "$entry" ] || page=${entry#*@}
    for try in 1 2; do
      rm -f "$OUT/$t.json"
      if node scripts/headless-test.mjs "http://localhost:$PORT/$page" "$OUT/$t.json" 90 "tests/drive-$t.js" check > "$OUT/$t.txt" 2>&1; then echo "ok    $t"; break; fi
      [ $try = 1 ] && { echo "again $t"; continue; }
      echo "FAIL  $t"; head -c 1500 "$OUT/$t.json" 2>/dev/null || tail -5 "$OUT/$t.txt"; echo; failed+=("$t")
    done
  done
fi
[ ${#failed[@]} = 0 ] && echo "all passed" || { echo "failed: ${failed[*]}"; exit 1; }
