#!/bin/sh
# Builds the app's pages (dist/) from the site's own files and web/: the site
# as it is, with the reader's worker replaced by the native reader.
set -e
cd "$(dirname "$0")"
SITE=../..
rm -rf dist
mkdir -p dist/omr dist/lib dist/samples
# (as .github/workflows/pages.yml, less what only a website needs)
(cd $SITE && cp -r *.html *.js styles.css manifest.webmanifest icon.svg icon-192.png icon-512.png favicon.ico fonts video "$OLDPWD/dist/")
cp $SITE/samples/tallis-if-ye-love-me.pdf $SITE/samples/tallis-if-ye-love-me.partsong.pdf dist/samples/
cp $SITE/omr/partsong_pdf.wasm dist/omr/ # copyist, for PDFs' drawings: still WebAssembly
# (onnxruntime too: the encoder on the webview's GPU, native-reader.js)
cp -r $SITE/lib/* dist/lib/
# No service worker (the app's files are in the app), and the reader isn't a worker.
rm -f dist/sw.js dist/omr-worker.js dist/decoder-worker.js
cp web/* dist/
# pdf.js's worker starts with what an older WebView lacks.
PDFJS=dist/lib/pdfjs-dist@6.4.299/build
mv $PDFJS/pdf.worker.min.mjs $PDFJS/pdf.worker.real.mjs
printf 'import "../../../older-webview.js";\nawait import("./pdf.worker.real.mjs");\n' > $PDFJS/pdf.worker.min.mjs
# The native reader before the app.
python3 - <<'PY'
import re
p = "dist/index.html"
s = open(p).read()
# The usage counts, as the site's, under the app's own page name ("/app": the
# counter would otherwise skip a page at localhost, where the app's pages are).
s, n = re.subn(r'(<script data-goatcounter="[^"]*")', r"""\1 data-goatcounter-settings='{"allow_local": true, "path": "/app"}'""", s)
assert n == 1, "the usage counter's script tag"
old = '<script type="module" src="app.js"'
assert s.count(old) == 1, "the app's script tag"
s = s.replace(old, '<script type="module" src="native-reader.js"></script>\n  ' + old)
open(p, "w").write(s)
# Links out of the app (websites, email) open in the phone's browser or mail app.
import glob
for p in glob.glob("dist/*.html"):
    s = open(p).read()
    assert s.count("</body>") == 1, p
    open(p, "w").write(s.replace("</body>", '<script src="native-links.js"></script>\n</body>'))
PY
# The build's name (stamp.sh), as the site's version is: in the bar at the top
# ("408_b32"), in About and in a report's details.
node $SITE/scripts/stamp-version.mjs dist "$(sh stamp.sh)" > /dev/null
# Android (the project tauri makes, src-tauri/gen/android, isn't kept): Take
# photo opens the camera only if the app may ask which app takes pictures
# (Android 11 on); without this it fell back to the file picker.
MANIFEST=src-tauri/gen/android/app/src/main/AndroidManifest.xml
if [ -f $MANIFEST ] && ! grep -q IMAGE_CAPTURE $MANIFEST; then
  python3 - $MANIFEST <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
q = '    <queries>\n        <intent><action android:name="android.media.action.IMAGE_CAPTURE" /></intent>\n    </queries>\n\n'
at = s.index("    <application")
open(p, "w").write(s[:at] + q + s[at:])
PY
fi
# iPhone: the project tauri made (src-tauri/gen/apple, not kept either) keeps
# the oldest iOS it was made for; the one meant is tauri.conf.json's (16.4, as
# the site needs).
if [ "$(uname)" = Darwin ]; then
  for f in src-tauri/gen/apple/project.yml src-tauri/gen/apple/*.xcodeproj/project.pbxproj; do
    [ -f "$f" ] && sed -i '' -e 's/iOS: 15\.0/iOS: 16.4/' -e 's/IPHONEOS_DEPLOYMENT_TARGET = 15\.0;/IPHONEOS_DEPLOYMENT_TARGET = 16.4;/' "$f"
  done
fi
# iPhone: the privacy manifest the App Store asks for, at the top of the app (a
# tauri resource would go in assets/, where Apple doesn't look).
if [ -d src-tauri/gen/apple/partsong-native_iOS ]; then
  cp src-tauri/PrivacyInfo.xcprivacy src-tauri/gen/apple/partsong-native_iOS/
  python3 - src-tauri/gen/apple/partsong-native.xcodeproj/project.pbxproj <<'PY'
import re, sys
p = sys.argv[1]
s = open(p).read()
if "PrivacyInfo.xcprivacy" not in s:
    ref, build, name = "50415254534F4E4750524956", "50415254534F4E4742554C44", "PrivacyInfo.xcprivacy"
    def after(pattern, line):
        global s
        s, n = re.subn(pattern, lambda m: m.group(0) + line, s)
        assert n == 1, f"{p}: {n} of {pattern}"
    after(r"/\* Begin PBXBuildFile section \*/\n", f"\t\t{build} /* {name} in Resources */ = {{isa = PBXBuildFile; fileRef = {ref} /* {name} */; }};\n")
    after(r"/\* Begin PBXFileReference section \*/\n", f'\t\t{ref} /* {name} */ = {{isa = PBXFileReference; lastKnownFileType = text.xml; name = {name}; path = "partsong-native_iOS/{name}"; sourceTree = "<group>"; }};\n')
    after(r"\n\t+\w{24} /\* LaunchScreen\.storyboard \*/,\n", f"\t\t\t\t{ref} /* {name} */,\n")
    after(r"\n\t+\w{24} /\* LaunchScreen\.storyboard in Resources \*/,\n", f"\t\t\t\t{build} /* {name} in Resources */,\n")
    open(p, "w").write(s)
PY
fi
# iPhone: its Core ML models are made from the same ONNX ones (native/coreml): an
# encoder from before a change of models would read wrong notes, and say nothing.
python3 - <<'PY'
import json
onnx, coreml = (json.load(open(f"src-tauri/{f}"))["bundle"]["resources"] for f in ["tauri.conf.json", "tauri.ios.conf.json"])
for which in ["segnet", "encoder"]:
    a, b = (next(k for k, v in r.items() if v.startswith(f"models/{which}.")).rstrip("/").rsplit(".", 1)[0] for r in [onnx, coreml])
    assert a == b, f"tauri.ios.conf.json has {b}, tauri.conf.json {a}: name the new one there, and run native/coreml/convert.sh"
    # (and what gpu-worker.js makes its 16-bit models with)
    c = json.load(open(f"web/{which}16.json"))["model"]
    assert a.rsplit("/", 1)[1] + ".onnx" == c, f"web/{which}16.json is for {c}, tauri.conf.json has {a}: run native/gpu16/make.py"
PY
# And reading goes on while the app is out of sight: a service the app starts
# for as long as it reads (android/ReadingService.kt; src/lib.rs, keep_reading).
if [ -f $MANIFEST ]; then
  cp android/ReadingService.kt src-tauri/gen/android/app/src/main/java/app/partsong/ReadingService.kt
  cp android/MainActivity.kt src-tauri/gen/android/app/src/main/java/app/partsong/MainActivity.kt
  if ! grep -q ReadingService $MANIFEST; then
    python3 - $MANIFEST <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
allowed = "".join(f'    <uses-permission android:name="android.permission.{n}" />\n' for n in ["FOREGROUND_SERVICE", "FOREGROUND_SERVICE_DATA_SYNC", "FOREGROUND_SERVICE_MEDIA_PROCESSING", "POST_NOTIFICATIONS", "WAKE_LOCK"])
at = s.index("    <uses-permission")
s = s[:at] + allowed + s[at:]
service = '        <service android:name=".ReadingService" android:exported="false" android:foregroundServiceType="dataSync|mediaProcessing" />\n'
at = s.index("    </application>")
open(p, "w").write(s[:at] + service + s[at:])
PY
  fi
fi
# A test build (stamp.sh: 579_b63) also opens the test site's links, so its
# shared-score page and the test app can be tried together (the test site has
# the same .well-known/assetlinks.json, native/build-all.sh). A build from main never does.
if [ -f $MANIFEST ]; then
  python3 - $MANIFEST "$(sh stamp.sh)" <<'PY'
import sys
p, name = sys.argv[1], sys.argv[2]
s = open(p).read()
f = """            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="partsong-test.vercel.app" android:path="/" />
            </intent-filter>
"""
test = "_b" in name
if test and f not in s:
    at = s.index("        </activity>")
    s = s[:at] + f + s[at:]
if not test:
    s = s.replace(f, "")
open(p, "w").write(s)
PY
fi
# And other apps can hand things to it (android/MainActivity.kt, take): a tapped
# https://partsong.app/ link opens the app (only the site's front page, where
# shared links point: #s=...; Android trusts the claim by the site's
# .well-known/assetlinks.json), and a PDF can be shared to it.
if [ -f $MANIFEST ] && ! grep -q 'android:host="partsong.app"' $MANIFEST; then
  python3 - $MANIFEST <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
filters = """            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="partsong.app" android:path="/" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/pdf" />
            </intent-filter>
"""
assert s.count("        </activity>") == 1, "the app's activity"
at = s.index("        </activity>")
open(p, "w").write(s[:at] + filters + s[at:])
PY
fi
# iPhone: a tapped https://partsong.app/#s=... link (a shared score, or a
# library brought across) opens the app (Universal Links): the app claims the
# site here, and the site agrees in its .well-known/apple-app-site-association.
# The system's word reaches src/lib.rs, opened. (Associated Domains needs the
# paid team: a build signed by a free Personal Team can't have it.)
ENT=src-tauri/gen/apple/partsong-native_iOS/partsong-native_iOS.entitlements
if [ -f $ENT ] && ! grep -q associated-domains $ENT; then
  python3 - $ENT <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
add = "\t<key>com.apple.developer.associated-domains</key>\n\t<array>\n\t\t<string>applinks:partsong.app</string>\n\t</array>\n"
if "<dict/>" in s: s = s.replace("<dict/>", "<dict>\n" + add + "</dict>")
else:
    assert s.count("</dict>") == 1, p
    s = s.replace("</dict>", add + "</dict>")
open(p, "w").write(s)
PY
fi
