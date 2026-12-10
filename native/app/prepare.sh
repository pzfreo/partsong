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
cp $SITE/samples/tallis-if-ye-love-me.pdf dist/samples/
cp $SITE/omr/partsong_pdf.wasm dist/omr/ # copyist, for PDFs' drawings: still WebAssembly
# The encoder on the webview's GPU (native-reader.js): the site's, with the site's reader module.
cp $SITE/omr/encoder_gpu*.mjs $SITE/omr/partsong_omr_fused.wasm $SITE/omr/partsong_omr.wasm dist/omr/
for lib in $(ls $SITE/lib | grep -v onnxruntime); do cp -r "$SITE/lib/$lib" dist/lib/; done
# No service worker (the app's files are in the app), and the reader isn't a worker.
rm -f dist/sw.js dist/omr-worker.js
cp web/* dist/
# pdf.js's worker starts with what an older WebView lacks.
PDFJS=dist/lib/pdfjs-dist@6.4.299/build
mv $PDFJS/pdf.worker.min.mjs $PDFJS/pdf.worker.real.mjs
printf 'import "../../../older-webview.js";\nawait import("./pdf.worker.real.mjs");\n' > $PDFJS/pdf.worker.min.mjs
# The native reader before the app; no usage counts from the app (a prototype's
# runs aren't visits to the site).
python3 - <<'PY'
import re
p = "dist/index.html"
s = open(p).read()
s, n = re.subn(r'\s*<script data-goatcounter=[^>]*></script>', "", s)
assert n == 1, "the usage counter's script tag"
old = '<script type="module" src="app.js"></script>'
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
