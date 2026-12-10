# Partsong native (prototype)

A test of running Partsong's reader natively in an app, to answer one question:
does a score read more reliably and faster than in the phone's browser?

- `reader/`: omr-rs (the site's page analysis and layout) driven natively, with
  all three of homr's models in homr-rs. No browser and no onnxruntime. Staves
  are read several at once (omr-rs's `wanted`), with the same result as one at
  a time. `cargo run --release --example read_png -- ../../models 6 page.png`
  reads PNGs on a computer.
- `app/`: a Tauri 2 app. Its page (`dist/`) draws each page of a PDF with pdf.js,
  or a photo, and hands it to the reader; it shows each page's time and the
  app's peak memory. It only measures: no playback.

## Building

Needs the models in `../models` and pdf.js in `../lib` (scripts/fetch-libs.sh),
Rust with the iOS targets, `cargo install tauri-cli`, Xcode, and CocoaPods.

    cd app/src-tauri
    cargo tauri icon ../../../icon-512.png   # once
    cargo tauri ios init                     # once: makes gen/apple
    cargo tauri ios build --target aarch64-sim
    xcrun simctl install booted "gen/apple/build/arm64-sim/Partsong Native.app"

A test run reads the sample at launch and writes `prototype.log` in the app's
data folder (`xcrun simctl get_app_container booted app.partsong.nativeprototype data`):

    SIMCTL_CHILD_PARTSONG_AUTORUN=1 SIMCTL_CHILD_PARTSONG_THREADS=6 \
      xcrun simctl launch booted app.partsong.nativeprototype

For a phone: `cargo tauri ios build` with a development team set
(`bundle > iOS > developmentTeam`, or APPLE_DEVELOPMENT_TEAM).
