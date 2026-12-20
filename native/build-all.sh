#!/bin/sh
# One build of everything from this code, under one name: the Android app
# (signed), the iPhone app (simulator), and the test site with the Android app
# on it; then each is tried (smoke/).
#
#   native/build-all.sh            build, try, and put on the test site
#   native/build-all.sh --bump     the same as a new build (BUILD goes up by one)
#   --no-site                      don't touch the test site
#   --no-smoke                     don't try the apps
#   --site-only                    only the test site, from this code (the apps there stay as they are)
#   --aab                          also the signed bundle for Google Play (out/partsong-N.aab)
#
# Needs: JDK 17, the Android SDK and NDK, Xcode with a booted simulator, uv,
# the upload key (~/keys/partsong-upload.jks, its password beside it), the
# vercel CLI, and the test site's folder (PARTSONG_TEST_SITE, which keeps the
# models and libraries between builds; default ~/.cache/partsong-test-site).
set -e
cd "$(dirname "$0")"
BUMP= SITE=1 SMOKE=1 AAB= APPS=1
for a in "$@"; do
  case $a in
    --bump) BUMP=1 ;;
    --no-site) SITE= ;;
    --no-smoke) SMOKE= ;;
    --aab) AAB=1 ;;
    --site-only) APPS= SMOKE= ;;
    *) echo "unknown: $a"; exit 2 ;;
  esac
done
[ -z "$(git status --porcelain)" ] || echo "note: there are changes not committed; the build has them"
[ -n "$BUMP" ] && echo $(($(cat app/BUILD) + 1)) > app/BUILD
NAME=$(sh app/stamp.sh)
N=$(cat app/BUILD)
echo "== build $NAME =="

export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Library/Android/sdk}
export NDK_HOME=${NDK_HOME:-$(ls -d "$ANDROID_HOME"/ndk/* | tail -1)}
PATH=$JAVA_HOME/bin:$PATH
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | tail -1)
KEYS=${PARTSONG_KEYS:-$HOME/keys}
mkdir -p out

if [ -n "$APPS" ]; then
sh coreml/convert.sh # (the iPhone app's Core ML models, where they aren't made yet)
echo "== Android =="
rm -f app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk # (so a build that fails can't pass off the last one)
# The stores' numbers, from the same place as the name (app/stamp.sh).
CODE="{\"version\":\"$(sh app/stamp.sh version)\",\"bundle\":{\"android\":{\"versionCode\":$(sh app/stamp.sh code)}}}"
(cd app/src-tauri && cargo tauri android build --apk --target aarch64 --config "$CODE" 2>&1 | grep -E "^error|error\[|^e: |Finished 1" -A4)
"$BT/zipalign" -f -p 4 app/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk out/aligned.apk
"$BT/apksigner" sign --ks "$KEYS/partsong-upload.jks" --ks-key-alias upload --ks-pass "file:$KEYS/partsong-upload.password" --out out/partsong-0.1.0.apk out/aligned.apk
grep -q "app.js?v=$NAME" app/dist/index.html || { echo "the app's pages aren't stamped $NAME"; exit 1; }

if [ -n "$AAB" ]; then
  echo "== Android, for Play =="
  B=app/src-tauri/gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab
  rm -f $B
  (cd app/src-tauri && cargo tauri android build --aab --target aarch64 --config "$CODE" 2>&1 | grep -E "^error|error\[|^e: |Finished 1" -A4)
  cp $B out/partsong-$N.aab
  jarsigner -keystore "$KEYS/partsong-upload.jks" -storepass:file "$KEYS/partsong-upload.password" out/partsong-$N.aab upload > /dev/null
  jarsigner -verify out/partsong-$N.aab | grep -q "jar verified" || { echo "the bundle isn't signed"; exit 1; }
  echo "for Play: native/out/partsong-$N.aab (version $(sh app/stamp.sh version), code $(sh app/stamp.sh code))"
fi

echo "== iPhone (simulator) =="
sh app/ios-icons.sh # (opaque: App Store Connect refuses the generated ones)
rm -rf app/src-tauri/gen/apple/build/arm64-sim/Partsong.app
(cd app/src-tauri && cargo tauri ios build --target aarch64-sim --config "$CODE" 2>&1 | grep -E "^error|error\[|Finished 1" -A2)
[ -d app/src-tauri/gen/apple/build/arm64-sim/Partsong.app ] || { echo "the iPhone build failed"; exit 1; }

fi

if [ -n "$SMOKE" ]; then
  echo "== trying the apps =="
  python3 smoke/android.py "$NAME" out/partsong-0.1.0.apk
  sh smoke/ios.sh "$NAME"
fi

if [ -n "$SITE" ]; then
  echo "== test site =="
  T=${PARTSONG_TEST_SITE:-$HOME/.cache/partsong-test-site}
  [ -d "$T/models" ] || { echo "no test site folder at $T (it keeps the models and libraries; set PARTSONG_TEST_SITE)"; exit 1; }
  # (as .github/workflows/pages.yml assembles the site)
  (cd .. && cp *.html llms.txt *.js styles.css stores.json manifest.webmanifest icon.svg icon-192.png icon-512.png favicon.ico og-image.png store-google-play.png store-app-store.svg robots.txt sitemap.xml "$T"/)
  # the reader, and the models fetch-models.sh names (the folder keeps them; a model that changes is copied in)
  cp -r ../omr "$T"/
  for m in $(sed -n '/^MODELS=(/,/^)/p' ../scripts/fetch-models.sh | grep -v '[()]'); do
    [ -f "$T/models/$m.onnx" ] || cp "../models/$m.onnx" "$T/models/" || { echo "no models/$m.onnx (scripts/fetch-models.sh)"; exit 1; }
  done
  cp ../manifest.webmanifest "$T"/ && node ../scripts/stores.mjs "$T" # (where to get the apps: nothing until stores.json has a listing)
  mkdir -p "$T/samples" "$T/.well-known" && cp ../samples/tallis-if-ye-love-me.pdf ../samples/tallis-if-ye-love-me.partsong.pdf "$T/samples/" && cp ../.well-known/assetlinks.json "$T/.well-known/"
  # Here "Get the app" is this build's APK, not Play's (Play's app wouldn't have what's being tried).
  [ -z "$APPS" ] || sed -i '' "s#\"play\":\"https://play.google.com/store/apps/details?id=app.partsong\"#\"play\":\"partsong-$N.apk\"#" "$T/app.js"
  node ../scripts/stamp-version.mjs "$T" "$NAME" > /dev/null
  # One Android app there, under this build's number (a new name each time:
  # a phone's download of the old name would otherwise be offered again).
  if [ -n "$APPS" ]; then
    find "$T" -maxdepth 1 -name "partsong-*.apk" -delete
    cp out/partsong-0.1.0.apk "$T/partsong-$N.apk"
  fi
  (cd "$T" && vercel deploy --prod --yes --project partsong-test > /dev/null 2>&1) || { echo "the deploy failed"; exit 1; }
  sleep 5
  curl -s "https://partsong-test.vercel.app/index.html?$(date +%s)" | grep -q "app.js?v=$NAME" || { echo "the test site isn't $NAME"; exit 1; }
  [ -z "$APPS" ] || [ "$(curl -s "https://partsong-test.vercel.app/partsong-$N.apk" | shasum | cut -d' ' -f1)" = "$(shasum out/partsong-0.1.0.apk | cut -d' ' -f1)" ] || { echo "the app on the test site isn't this build"; exit 1; }
  echo "test site: https://partsong-test.vercel.app ($NAME)"
  [ -z "$APPS" ] || echo "Android:   https://partsong-test.vercel.app/partsong-$N.apk"
fi
echo "== done: $NAME =="
