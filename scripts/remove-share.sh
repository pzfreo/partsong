#!/bin/sh
# Removes a shared score's stored copy, given its link (a reported score:
# terms.html). The copy is encrypted; the link carries its name and its key.
#   scripts/remove-share.sh 'https://partsong.app/#s=<id>.<key>'          asks first
#   scripts/remove-share.sh 'https://partsong.app/#s=<id>.<key>' --yes    removes it
# To look at it before removing: open the link in Partsong.
# Uses the wrangler login, like problem-log.sh. There is no undoing it.
set -e
ID=$(printf %s "$1" | sed -n 's/.*#s=\([A-Za-z0-9_-]\{22\}\)\.[A-Za-z0-9_-]\{43\}$/\1/p')
[ -n "$ID" ] || { echo "not a Partsong share link: $1"; exit 2; }
cd "$(dirname "$0")/../relay"
if [ "$2" != "--yes" ]; then
  printf "Remove the shared copy %s for good? (y/N) " "$ID"; read A
  [ "$A" = y ] || { echo "left as it is"; exit 1; }
fi
npx wrangler r2 object delete "partsong-shares/$ID" --remote
echo "removed: the link now says it has expired"
