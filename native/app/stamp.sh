#!/bin/sh
# One number for the site and the apps: the live site's version (commits on
# main), which is what a build made from main is called ("460", shown as v460).
# A build from anywhere else is a test: that number and BUILD ("460_b3"), which
# goes up by one for each build given out.
#   stamp.sh          the name, as shown beside "beta" and in About
#   stamp.sh version  for the stores: 1.460.0 (a test: 1.460.3)
#   stamp.sh code     Android's own number, which Play takes once and only higher: 460003
cd "$(dirname "$0")"
BASE=$(git rev-list --count main)
N=$(cat BUILD)
RELEASE=
[ "$(git rev-parse HEAD)" = "$(git rev-parse main)" ] && RELEASE=1
case $1 in
  version) [ -n "$RELEASE" ] && echo "1.$BASE.0" || echo "1.$BASE.$N" ;;
  code) echo $((BASE * 1000 + N)) ;;
  *) [ -n "$RELEASE" ] && echo "$BASE" || echo "${BASE}_b$N" ;;
esac
