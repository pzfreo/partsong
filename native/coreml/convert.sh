#!/bin/sh
# Makes the iPhone app's Core ML models (models/*.mlmodelc, not in git) from the
# reader's ONNX ones (scripts/fetch-models.sh). Needed once, and again when a
# model changes. Needs Xcode and uv; coremltools and onnx come from PyPI.
set -e
cd "$(dirname "$0")/../.."
WORK=$(mktemp -d)
make() { # <which> <onnx> <name>
  uv run --no-project --python 3.12 --with coremltools==9.0 --with onnx==1.23.2 python native/coreml/convert.py "$1" "$2" "$WORK/$3.mlpackage"
  mkdir -p "$WORK/out"
  xcrun coremlcompiler compile "$WORK/$3.mlpackage" "$WORK/out" > /dev/null
  mkdir -p "models/$3.mlmodelc"
  cp -R "$WORK/out/$3.mlmodelc/." "models/$3.mlmodelc/"
  echo "models/$3.mlmodelc"
}
make segnet models/segnet_308-*.onnx segnet_308
make encoder models/encoder_pytorch_model_509-*.onnx encoder_509
