#!/bin/sh
# Builds the music reader (omr-rs, on homr-rs at the revision in its
# Cargo.toml) to omr/partsong_omr.wasm with WebAssembly SIMD, and
# omr/partsong_omr_fused.wasm with relaxed SIMD as well: homr-rs's decoder
# matches homr exactly there only where the browser fuses multiply-adds,
# which the worker checks before using it.
set -e
cd "$(dirname "$0")/../omr-rs"
# The same bytes on any machine: the compilers pinned (stable, and the nightly
# by its commit date: rustup toolchain install nightly-2026-11-02), and the
# paths built into panic messages made the same whoever builds it.
STABLE=1.99.0
NIGHTLY_DATE=2026-11-01
cargo +$STABLE --version >/dev/null || { echo "Needs Rust $STABLE: rustup toolchain install $STABLE --target wasm32-unknown-unknown"; exit 1; }
rustc +nightly -vV | grep -q "commit-date: $NIGHTLY_DATE" || { echo "Needs +nightly to be the nightly of $NIGHTLY_DATE (rustup toolchain install nightly-2026-11-02 --component rust-src, and link it as nightly)"; exit 1; }
ROOT=$(cd .. && pwd)
REMAP="--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$HOME/.rustup=/rustup --remap-path-prefix=$ROOT=/partsong"
RUSTFLAGS="-C target-feature=+simd128 $REMAP" cargo +$STABLE build --release --target wasm32-unknown-unknown --target-dir target/simd
cp target/simd/wasm32-unknown-unknown/release/partsong_omr.wasm ../omr/partsong_omr.wasm
RUSTFLAGS="-C target-feature=+simd128,+relaxed-simd $REMAP" cargo +$STABLE build --release --target wasm32-unknown-unknown --target-dir target/fused
cp target/fused/wasm32-unknown-unknown/release/partsong_omr.wasm ../omr/partsong_omr_fused.wasm
# Shared-memory builds for homr-rs's multithreaded exact encoder (used when
# the page is cross-origin isolated). Stock std can't link shared memory, so
# these rebuild it on nightly (rustup component add rust-src --toolchain nightly).
THREADS="-C link-arg=--shared-memory -C link-arg=--import-memory -C link-arg=--export-memory -C link-arg=--max-memory=1073741824 -C link-arg=--export=__stack_pointer -C link-arg=--export-if-defined=__wasm_init_tls -C link-arg=--export-if-defined=__tls_size -C link-arg=--export-if-defined=__tls_align"
for v in threads:+simd128 threads_fused:+simd128,+relaxed-simd; do
  name=${v%%:*}
  RUSTFLAGS="-C target-feature=${v#*:},+atomics,+bulk-memory,+mutable-globals $THREADS $REMAP" \
    cargo +nightly build -Z build-std=std,panic_abort --release --target wasm32-unknown-unknown --features threads --target-dir target/$name
  cp target/$name/wasm32-unknown-unknown/release/partsong_omr.wasm ../omr/partsong_omr_$name.wasm
done
# homr-rs's host side of the worker pool, from the same revision.
homr=$(dirname "$(cargo metadata --format-version 1 | python3 -c 'import json,sys; print(next(p["manifest_path"] for p in json.load(sys.stdin)["packages"] if p["name"]=="homr-rs"))')")
cp "$homr/tools/encoder_pool.mjs" "$homr/tools/encoder_worker.mjs" "$homr/tools/encoder_gpu.mjs" "$homr/tools/encoder_gpu_math.mjs" "$homr/tools/encoder_gpu_kernels.mjs" ../omr/
# Partsong's own change to the pool (a thread that fails to start fails the
# pool, not the page): stops the build if it no longer applies.
patch -s ../omr/encoder_pool.mjs < ../scripts/encoder_pool.patch
# copyist's reading of a PDF's drawing (pdf-drawing.js), from pdf-rs.
(cd ../pdf-rs && RUSTFLAGS="-C target-feature=+simd128 $REMAP" cargo +$STABLE build --release --target wasm32-unknown-unknown)
cp ../pdf-rs/target/wasm32-unknown-unknown/release/partsong_pdf.wasm ../omr/partsong_pdf.wasm
ls -l ../omr/*.wasm
