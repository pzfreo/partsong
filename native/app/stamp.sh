#!/bin/sh
# The build's name, the same in the Android app, the iPhone app and the test
# site made from this code: the live site's version (commits on main) and the
# number in BUILD, which goes up by one for each build given out.
cd "$(dirname "$0")"
echo "$(git rev-list --count main)_b$(cat BUILD)"
