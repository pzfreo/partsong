// The app's music reader, in the place of the site's worker (omr-worker.js):
// the same messages in and out, with the reading done natively (the app's
// Rust side: reader_init, reader_layout, reader_recognise, reader_stop).
// app.js uses window.PartsongNativeReader where it's there.
import "./older-webview.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
// Android's webview can't send bytes as they are: base64 there.
const RAW_BYTES = !/Android/.test(navigator.userAgent);

// A picture the reader can open itself: a PNG, or a JPEG turned as its tag
// says (not mirrored), no larger than a page is read at. { w, h } as it's
// shown and turn, the clockwise turn its tag asks for; null for any other.
const MAX_SIDE = 4200; // (app.js: normalise)
const TAG_TURN = { 1: 0, 3: 180, 6: 90, 8: 270 }; // (orient.js)
function picture(bytes) {
  const v = new DataView(bytes);
  if (v.byteLength < 24) return null;
  let w, h, turn = 0;
  if (v.getUint32(0) === 0x89504e47) {
    [w, h] = [v.getUint32(16), v.getUint32(20)];
  } else if (v.getUint16(0) === 0xffd8) {
    for (let p = 2; p + 9 < v.byteLength && v.getUint8(p) === 0xff; ) {
      const marker = v.getUint8(p + 1);
      const len = v.getUint16(p + 2);
      if (marker === 0xe1 && v.getUint32(p + 4) === 0x45786966) {
        const tiff = p + 10;
        const le = v.getUint16(tiff) === 0x4949;
        const ifd = tiff + v.getUint32(tiff + 4, le);
        const count = ifd + 2 <= v.byteLength ? v.getUint16(ifd, le) : 0;
        for (let i = 0; i < count; i++) {
          const e = ifd + 2 + i * 12;
          if (e + 10 > v.byteLength) break;
          if (v.getUint16(e, le) === 0x0112) turn = TAG_TURN[v.getUint16(e + 8, le)];
        }
      }
      // (the frame's size: SOF0 to SOF15, less the tables that share the numbers)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        [h, w] = [v.getUint16(p + 5), v.getUint16(p + 7)];
        break;
      }
      if (marker === 0xda) break;
      p += 2 + len;
    }
    if (turn === 90 || turn === 270) [w, h] = [h, w];
  }
  if (!w || !h || turn === undefined || Math.max(w, h) > MAX_SIDE) return null;
  return { w, h, turn };
}

// Any other picture, as a PNG: decoded here, as the site's worker does it.
async function png(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  canvas.getContext("2d").drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// A request's parts in one block: the header's length, the header (JSON),
// then the picture, the kept segmentation and the drawing.
async function request(data) {
  const pic = picture(data.image);
  const image = pic ? new Uint8Array(data.image) : await png(data.image);
  const classes = data.classes ? new Uint8Array(data.classes.buffer ?? data.classes, data.classes.byteOffset ?? 0, data.classes.byteLength) : new Uint8Array(0);
  const drawing = data.drawing ? new Uint8Array(data.drawing.buffer, data.drawing.byteOffset, data.drawing.byteLength) : new Uint8Array(0);
  const header = new TextEncoder().encode(JSON.stringify({ image: image.length, classes: classes.length, drawing: drawing.length, systems: data.systems ? JSON.parse(data.systems) : [], turn: pic?.turn ?? 0, sent: Date.now() }));
  const block = new Uint8Array(4 + header.length + image.length + classes.length + drawing.length);
  new DataView(block.buffer).setUint32(0, header.length, true);
  let at = 4;
  for (const part of [header, image, classes, drawing]) {
    block.set(part, at);
    at += part.length;
  }
  return RAW_BYTES ? block : { b64: base64(block) };
}

// What the page's own work on pictures took since the last request (the
// reader's log says it with each request): decoding and PNG encoding.
const spent = { decode: 0, encode: 0, answered: performance.now() };
for (const [owner, name, key] of [[window, "createImageBitmap", "decode"], [OffscreenCanvas.prototype, "convertToBlob", "encode"]]) {
  const real = owner[name];
  owner[name] = async function (...args) {
    const t = performance.now();
    try {
      return await real.apply(this, args);
    } finally {
      spent[key] += performance.now() - t;
    }
  };
}

// How opening a PDF went, for the log (a phone took 14 s for each page after
// the first): when each page's PNG was asked for and how long it and each
// picture decode took, in seconds from the first; the page's longest stall;
// when the reader was ready.
const opening = { from: 0, png: [], bitmap: [], stall: 0, ready: null };
const since = (t) => ((t - opening.from) / 1000).toFixed(1);
const note = (list, t) => {
  opening.from ||= t;
  list.push(`${since(t)}+${((performance.now() - t) / 1000).toFixed(1)}`);
  if (list.length > 6) list.shift();
};
{
  const real = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (done, type, ...rest) {
    const t = performance.now();
    const usual = () => real.call(this, (blob) => (note(opening.png, t), done(blob)), type, ...rest);
    if (type && type !== "image/png") return usual();
    quickPng(this).then(
      (blob) => (blob ? (note(opening.png, t), done(blob)) : usual()),
      () => usual(),
    );
  };
  const bitmap = window.createImageBitmap;
  window.createImageBitmap = async function (...args) {
    const t = performance.now();
    try {
      return await bitmap.apply(this, args);
    } finally {
      note(opening.bitmap, t);
    }
  };
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (!document.hidden) opening.stall = Math.max(opening.stall, now - last - 100);
    last = now;
  }, 100);
}
// A canvas as a PNG, made here: an Android phone's webview took 13 s over its
// own for a PDF's page (Chrome on the same phone doesn't). Rows as they are
// (no filter), deflated by the webview. Null for a canvas that isn't opaque
// or can't be read, which the webview's own does.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function chunk(name, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}
async function quickPng(canvas) {
  const { width: w, height: h } = canvas;
  if (!w || !h || !window.CompressionStream) return null;
  const px = canvas.getContext("2d")?.getImageData(0, 0, w, h).data;
  if (!px) return null;
  const rows = new Uint8Array(h * (1 + w * 3));
  let at = 0;
  let alpha = 255;
  for (let y = 0, i = 0; y < h; y++) {
    at++; // (the row's filter: none)
    for (let x = 0; x < w; x++, i += 4) {
      rows[at++] = px[i];
      rows[at++] = px[i + 1];
      rows[at++] = px[i + 2];
      alpha &= px[i + 3];
    }
  }
  if (alpha !== 255) return null;
  const deflated = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, w);
  view.setUint32(4, h);
  head.set([8, 2, 0, 0, 0], 8); // 8 bits a channel, RGB
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflated), chunk("IEND", new Uint8Array(0))], { type: "image/png" });
}

const openingLine = () =>
  `Opening (s): PNGs ${opening.png.join(", ") || "none"}; decodes ${opening.bitmap.join(", ") || "none"}; longest stall ${Math.round(opening.stall)} ms; reader ready at ${opening.ready === null ? "?" : since(opening.ready)}`;

// Whether this webview has a GPU a page can use (WebGPU), for the log: the
// reader doesn't use one yet, and whether it could is a fact about the phone.
async function gpuHere() {
  try {
    if (!navigator.gpu) return `WebGPU here: none (secure context: ${isSecureContext})`;
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return "WebGPU here: no adapter";
    const i = adapter.info ?? {};
    return `WebGPU here: ${[i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(" ") || "an adapter"}${adapter.features.has("shader-f16") ? ", shader-f16" : ""}, buffers to ${Math.round(adapter.limits.maxBufferSize / 1e6)} MB`;
  } catch (e) {
    return `WebGPU here: failed (${e.message})`;
  }
}

// The encoder on the webview's GPU: the site's own (omr/encoder_gpu.mjs, with
// the site's reader module for its plan, its self-test and its weights), the
// same results as the encoder in the app. The app's reader sends each staff's
// image ("reader-encode") and gets its context back (reader_context); the
// decoders stay in the app, several at once. Started once, when a reader
// first starts; where there's no GPU, or it fails its self-test, the app's
// own encoder reads on.
const IMAGE_BYTES = 256 * 1280 * 4;
const CONTEXT_BYTES = 1280 * 512 * 4;
const MODEL_PIECE = 4 << 20;
const gpuWork = { staves: 0, encode: 0, handOver: 0, said: "" };
let gpuEncoder = null;
async function startGpuEncoder() {
  const t0 = performance.now();
  // (Test switch, for a simulator without a GPU: the module's own encoder in
  // the GPU's place, slowly, so the hand-over to the app and back is tried.)
  const pretend = !!window.PARTSONG_ENCODER_TEST;
  if (!pretend && !(await navigator.gpu?.requestAdapter())) return "no GPU here";
  let rs = null;
  for (const file of ["omr/partsong_omr_fused.wasm", "omr/partsong_omr.wasm"]) {
    try {
      const e = (await WebAssembly.instantiateStreaming(fetch(file), {})).instance.exports;
      if (file.includes("fused") && e.encoder_fused_simd_supported() !== 1) continue;
      rs = e;
      break;
    } catch {}
  }
  if (!rs) return "the reader module didn't load";
  rs.panic_hook?.();
  let [size, piece] = await invoke("encoder_model", { from: 0, to: MODEL_PIECE });
  const model = rs.decoder_alloc(size);
  for (let at = 0; ; ) {
    const bytes = Uint8Array.fromBase64(piece);
    new Uint8Array(rs.memory.buffer, model + at, bytes.length).set(bytes);
    at += bytes.length;
    if (at >= size || !bytes.length) break;
    [, piece] = await invoke("encoder_model", { from: at, to: at + MODEL_PIECE });
  }
  const encoder = rs.encoder_load(model, size);
  rs.decoder_free(model, size);
  if (!encoder) return "the encoder's model didn't load";
  const image = rs.decoder_alloc(IMAGE_BYTES);
  const context = rs.decoder_alloc(CONTEXT_BYTES);
  const { EncoderGPU } = await import("./omr/encoder_gpu.mjs");
  let gpu = pretend
    ? { status: { backend: "gpu" }, encode: async (i, c) => ({ backend: rs.encoder_run(encoder, i, c) === 1 ? "gpu" : "cpu" }) }
    : await EncoderGPU.create({ exports: rs, encoder, timestamps: true }); // (timestamps: the GPU's own time, for the log)
  if (gpu.status.backend !== "gpu") {
    gpu.destroy(); // (as the site has it, without)
    gpu = await EncoderGPU.create({ exports: rs, encoder });
  }
  if (gpu.status.backend !== "gpu") {
    const why = String(gpu.status.reason ?? "self-test failed").slice(0, 120);
    gpu.destroy();
    return why;
  }
  // What a staff takes with nothing else going on (a blank one), for the log.
  let alone = "";
  if (!pretend) {
    new Uint8Array(rs.memory.buffer, image, IMAGE_BYTES).fill(0);
    const times = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      const r = await gpu.encode(image, context);
      if (r.backend !== "gpu") return `a blank staff failed its checks (${String(r.reason).slice(0, 80)})`;
      times.push(`${Math.round(performance.now() - t)}${r.gpu_ms == null ? "" : ` (${Math.round(r.gpu_ms)} on the GPU)`}`);
    }
    alone = `, a staff alone ${times.join(", ")} ms`;
  }
  let last = Promise.resolve();
  await listen("reader-encode", ({ payload: { id, image: staff } }) => {
    const asked = performance.now();
    // one staff at a time: the encoder and the module's memory are one
    last = last.then(async () => {
      let b64 = null;
      try {
        const t = performance.now();
        new Uint8Array(rs.memory.buffer, image, IMAGE_BYTES).set(Uint8Array.fromBase64(staff));
        const r = await gpu.encode(image, context);
        // (a staff that trips the GPU's checks is read by the module's own encoder, slowly: the app's from then on)
        if (r.backend !== "gpu") invoke("reader_gpu", { ready: false });
        gpuWork.encode += performance.now() - t;
        b64 = new Uint8Array(rs.memory.buffer, context, CONTEXT_BYTES).toBase64();
      } catch {
        invoke("reader_gpu", { ready: false });
      }
      await invoke("reader_context", { id, context: b64 }).catch(() => {});
      gpuWork.staves++;
      gpuWork.handOver += performance.now() - asked;
    });
  });
  await invoke("reader_gpu", { ready: true });
  return `self-test passed, ready in ${Math.round(performance.now() - t0)} ms${alone}`;
}
const gpuLine = () => `Encoder on the GPU: ${gpuWork.said || "not started"}${gpuWork.staves ? `; ${gpuWork.staves} staves so far, ${Math.round(gpuWork.encode / gpuWork.staves)} ms each to encode, ${Math.round(gpuWork.handOver / gpuWork.staves)} ms from asked to answered` : ""}`;

class NativeReader {
  onmessage = null;
  onerror = null;
  #stopped = false;
  #gpu = "";
  #unlisten = listen("reader-log", (e) => this.#post({ type: "log", msg: e.payload }));

  #post(data) {
    if (!this.#stopped) this.onmessage?.({ data });
  }

  async postMessage(data) {
    if (data.type === "layout" || data.type === "recognise") {
      this.#post({ type: "log", msg: `Asked (${data.type}) ${Math.round(performance.now() - spent.answered)} ms after the last answer: pictures decoded in ${Math.round(spent.decode)} ms, PNGs made in ${Math.round(spent.encode)} ms` });
      spent.decode = spent.encode = 0;
    }
    try {
      if (data.type === "init") {
        const t0 = performance.now();
        const threads = await invoke("reader_init");
        this.#post({ type: "log", msg: `Native reader ready in ${Math.round(performance.now() - t0)} ms (${threads} threads)` });
        opening.ready = performance.now();
        this.#gpu = await gpuHere();
        this.#post({ type: "log", msg: this.#gpu });
        // (Not waited for: a read that starts first uses the app's encoder till it's ready.)
        if (!data.noGpu) gpuEncoder ??= startGpuEncoder().catch((e) => `failed (${e.message})`).then((said) => {
          gpuWork.said = said;
          this.#post({ type: "log", msg: gpuLine() });
        });
        this.#post({ type: "ready", gpu: false });
      } else if (data.type === "tune") {
        this.#post({ type: "tuned", threads: null });
      } else if (data.type === "layout") {
        const t0 = performance.now();
        const body = await request(data);
        const t1 = performance.now();
        const r = await invoke("reader_layout", body);
        this.#post({ type: "log", msg: `Handed over (layout): prepared in ${Math.round(t1 - t0)} ms, ${Math.round((body.b64?.length ?? body.length) / 1e3)} kB, answered in ${Math.round(performance.now() - t1)} ms` });
        const classes = r.classes ? Uint8Array.from(atob(r.classes), (c) => c.charCodeAt(0)) : null;
        this.#post({ type: "result", id: data.id, ...JSON.parse(r.layout), classes });
      } else if (data.type === "recognise") {
        const t0 = performance.now();
        const body = await request(data);
        const t1 = performance.now();
        const r = await invoke("reader_recognise", body);
        this.#post({ type: "log", msg: `Handed over (recognise): prepared in ${Math.round(t1 - t0)} ms, ${Math.round((body.b64?.length ?? body.length) / 1e3)} kB, answered in ${Math.round(performance.now() - t1)} ms` });
        // (again after each page: a problem report carries only the log's last lines)
        if (this.#gpu) this.#post({ type: "log", msg: this.#gpu });
        this.#post({ type: "log", msg: openingLine() });
        this.#post({ type: "log", msg: gpuLine() });
        this.#post({ type: "result", id: data.id, xml: r.xml, ms: r.ms });
      }
      spent.answered = performance.now();
    } catch (e) {
      // (a read stopped by terminate() has nobody waiting)
      const msg = typeof e === "string" ? e : (e?.msg ?? e?.message ?? String(e));
      this.#post({ type: "error", id: data.id, msg, panic: !!e?.panic, seen: e?.seen ?? null });
    }
  }

  terminate() {
    this.#stopped = true;
    this.#unlisten.then((off) => off());
    invoke("reader_stop").catch(() => {});
  }
}

// The size the reader will see a picture at ([w, h]), if it can open it as it is.
NativeReader.size = (bytes) => {
  const pic = picture(bytes);
  return pic && [pic.w, pic.h];
};
window.PartsongNativeReader = NativeReader;
