// The app's music reader, in the place of the site's worker (omr-worker.js):
// the same messages in and out, with the reading done natively (the app's
// Rust side: reader_init, reader_layout, reader_recognise, reader_stop).
// app.js uses window.PartsongNativeReader where it's there.
import "./older-webview.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
// Android's webview can't send bytes as they are: base64 there.
const RAW_BYTES = !/Android/.test(navigator.userAgent);
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];

// The page's picture as a PNG: the reader opens that itself (a PNG says the
// same pixels to every decoder; a JPEG doesn't, so a photo is decoded here, as
// the site's worker does it, and handed on as a PNG).
async function png(bytes) {
  const head = new Uint8Array(bytes, 0, 4);
  if (PNG_MAGIC.every((b, i) => head[i] === b)) return new Uint8Array(bytes);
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
  const image = await png(data.image);
  const classes = data.classes ? new Uint8Array(data.classes.buffer ?? data.classes, data.classes.byteOffset ?? 0, data.classes.byteLength) : new Uint8Array(0);
  const drawing = data.drawing ? new Uint8Array(data.drawing.buffer, data.drawing.byteOffset, data.drawing.byteLength) : new Uint8Array(0);
  const header = new TextEncoder().encode(JSON.stringify({ image: image.length, classes: classes.length, drawing: drawing.length, systems: data.systems ? JSON.parse(data.systems) : [], sent: Date.now() }));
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

class NativeReader {
  onmessage = null;
  onerror = null;
  #stopped = false;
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

window.PartsongNativeReader = NativeReader;
