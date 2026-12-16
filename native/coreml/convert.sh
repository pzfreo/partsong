#!/bin/sh
# Makes the iPhone app's Core ML models (models/*.mlmodelc, not in git) from the
# ONNX ones the app has (tauri.conf.json; scripts/fetch-models.sh), each under
# the same name. One already made is kept: after a change to convert.py, delete
# it first. Needs Xcode and uv; coremltools and onnx come from PyPI.
set -e
cd "$(dirname "$0")/../.."
WORK=$(mktemp -d)
for which in segnet encoder; do
  name=$(sed -n "s#.*models/\($which[^\"]*\)\.onnx\": .*#\1#p" native/app/src-tauri/tauri.conf.json)
  [ -f "models/$name.onnx" ] || { echo "no models/$name.onnx (scripts/fetch-models.sh)" >&2; exit 1; }
  if [ ! -d "models/$name.mlmodelc" ]; then
    uv run --no-project --python 3.12 --with coremltools==9.0 --with onnx==1.23.2 python native/coreml/convert.py $which "models/$name.onnx" "$WORK/$name.mlpackage"
    xcrun coremlcompiler compile "$WORK/$name.mlpackage" "$WORK" > /dev/null
    mv "$WORK/$name.mlmodelc" models/
  fi
  echo "models/$name.mlmodelc"
done
