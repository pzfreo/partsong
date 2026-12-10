#!/bin/sh
# What the app's page needs beside its own files: pdf.js (as on the site) and
# the sample score. The models are bundled from ../../models by tauri.conf.json.
set -e
cd "$(dirname "$0")"
mkdir -p dist/lib
rm -rf dist/lib/pdfjs-dist@6.4.299
cp -r ../../lib/pdfjs-dist@6.4.299 dist/lib/
cp ../../samples/tallis-if-ye-love-me.pdf dist/sample.pdf
