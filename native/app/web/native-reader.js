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
  const header = new TextEncoder().encode(JSON.stringify({ image: image.length, classes: classes.length, drawing: drawing.length, systems: data.systems ? JSON.parse(data.systems) : [], turn: pic?.turn ?? 0, ahead: !!data.ahead, read: data.read ?? "", sent: Date.now() }));
  const block = new Uint8Array(4 + header.length + image.length + classes.length + drawing.length);
  new DataView(block.buffer).setUint32(0, header.length, true);
  let at = 4;
  for (const part of [header, image, classes, drawing]) {
    block.set(part, at);
    at += part.length;
  }
  return RAW_BYTES ? block : { b64: base64(block) };
}

// Pictures made by the page (a photo made smaller or turned, a double page's
// halves, photos to share) are made in a worker on Android: its webview leaves
// the page's own till the page is idle, up to 14 s for each (in the emulator a
// JPEG took 13.1 s on a busy page, and 0.1 s in a worker of the same page).
if (!RAW_BYTES) {
  const real = OffscreenCanvas.prototype.convertToBlob;
  const copy = window.createImageBitmap.bind(window);
  let before = Promise.resolve(); // one at a time, for memory
  let worker = null;
  const inWorker = async (canvas, options) => {
    const bitmap = await copy(canvas);
    worker ??= new Worker(new URL("picture-worker.js", import.meta.url), { type: "module" });
    let timer; // (a worker the webview ends may say nothing, and every picture after waits behind this one)
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("the worker didn't answer")), 20000);
      worker.onmessage = ({ data }) => (data.blob ? resolve(data.blob) : reject(new Error(data.error)));
      worker.onerror = (e) => reject(new Error(e.message || "the worker failed"));
      worker.postMessage({ bitmap, options }, [bitmap]);
    }).finally(() => clearTimeout(timer));
  };
  OffscreenCanvas.prototype.convertToBlob = async function (options) {
    const t = performance.now();
    const made = before.then(() => inWorker(this, options));
    before = made.catch(() => {});
    const blob = await made.catch(() => {
      worker?.terminate();
      worker = null;
      return real.call(this, options);
    });
    note(opening.png, t);
    return blob;
  };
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
  `Opening (s): pictures made ${opening.png.join(", ") || "none"}; decodes ${opening.bitmap.join(", ") || "none"}; longest stall ${Math.round(opening.stall)} ms; reader ready at ${opening.ready === null ? "?" : since(opening.ready)}`;

// Sharing where the webview has none of its own (Android's): the phone's share
// sheet through the app (share), for share.js's shareLink and shareFile.
if (!navigator.share) {
  navigator.canShare = (data) => !!(data?.text || data?.url || data?.files?.length === 1);
  navigator.share = async (data) => {
    const f = data.files?.[0];
    const file = f ? [f.name, f.type, new Uint8Array(await f.arrayBuffer()).toBase64()] : null;
    await invoke("share", { title: data.title ?? "", text: data.text ?? data.url ?? null, file });
  };
}

// What another app handed over (android/MainActivity.kt: a Partsong link that
// was tapped, or a PDF shared to Partsong), picked up when the app says so, and
// whenever the page loads or comes into view: a link goes to the page as a tapped link does in a browser (its
// #fragment), a file as one chosen with Open PDF. Looked for a few times: the
// file is still being copied in as the app appears.
async function takeIncoming() {
  for (const wait of [0, 500, 1500, 3000]) {
    await new Promise((r) => setTimeout(r, wait));
    const got = await invoke("incoming").catch(() => null);
    if (!got) continue;
    const [kind, value] = got;
    // (a shared score's link, or the team's switch for opening a problem report's pages: app.js, reportsSwitch)
    if (kind === "link" && /^(s=[\w-]{22}\.[\w-]{43}|reports=[\w-]{1,64})$/.test(value)) location.hash = `#${value}`;
    else if (kind === "file") {
      const bytes = await invoke("incoming_file").catch(() => null);
      if (bytes) dispatchEvent(new CustomEvent("partsong-open", { detail: [new File([bytes], value, { type: "application/pdf" })] }));
    }
    return;
  }
}
addEventListener("load", takeIncoming);
addEventListener("partsong-incoming", takeIncoming); // (the app's own word that something has come)
document.addEventListener("visibilitychange", () => document.hidden || takeIncoming());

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

// The encoder and the staff finder on the webview's GPU: onnxruntime on
// WebGPU with homr's models, as the site's reader has them where there's a
// GPU. The app's reader sends each staff's image ("reader-encode") and each
// batch of tiles ("reader-segment") and gets the context, or the tiles' class
// maps, back (reader_context); the decoders stay in the app, several at once.
// Started as the app opens; where there's no GPU, or it fails, the app's own
// models read on.
const MODEL_PIECE = 4 << 20;
const CPU_STAFF_KEY = "partsong.native.cpuStaff.1";
const gpuWork = { staves: 0, encode: 0, unpack: 0, pack: 0, back: 0, handOver: 0, batches: 0, tiles: 0, segment: 0, segmentAll: 0, said: "", systems: "" };
let gpuEncoder = null;
const beginGpuEncoder = (then) =>
  (gpuEncoder ??= startGpuEncoder()
    .catch((e) => `failed (${e.message})`)
    .then((said) => void (gpuWork.said = said))).then(then);
// (where there's a GPU: it takes some seconds to be ready (a phone: 6 s), and
// a read that starts first uses the app's encoder)
// (Not on an iPhone or iPad: iOS ends a page that holds 1.5 GB, and on an
// iPhone SE the two models here took it there, at the start of every read. The
// app's own models are outside the page, and took 400 MB in all.)
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
setTimeout(async () => {
  if (await navigator.gpu?.requestAdapter().catch(() => null)) beginGpuEncoder();
}, 300);
// onnxruntime runs in a worker of its own (gpu-worker.js), so that loading the
// models and each run don't hold this page up; the app's messages only reach
// the page, which passes them on.
async function startGpuEncoder() {
  if (IOS && !window.PARTSONG_ENCODER_TEST) return "not used on an iPhone or iPad (memory)";
  const t0 = performance.now();
  // (Test switch, for a simulator without a GPU: onnxruntime on the
  // processor, slowly, so the hand-over to the app and back is tried.)
  const pretend = !!window.PARTSONG_ENCODER_TEST;
  if (!pretend && !(await navigator.gpu?.requestAdapter().catch(() => null))) return "no GPU here";
  const worker = new Worker(new URL("gpu-worker.js", import.meta.url), { type: "module" });
  const waiting = new Map(); // id -> what to do with the worker's answer
  let ready; // the worker's word on each model, as it comes
  const word = () => new Promise((resolve) => (ready = resolve));
  worker.onerror = (e) => ready?.({ type: "failed", why: e.message || "the worker failed" });
  worker.onmessage = async ({ data }) => {
    if (data.type === "need") {
      // The worker couldn't fetch a model itself: in pieces through the app.
      const name = data.name;
      let [size, piece] = await invoke("encoder_model", { name, from: 0, to: MODEL_PIECE });
      const model = new Uint8Array(size);
      for (let at = 0; ; ) {
        const bytes = Uint8Array.fromBase64(piece);
        model.set(bytes, at);
        at += bytes.length;
        if (at >= size || !bytes.length) break;
        [, piece] = await invoke("encoder_model", { name, from: at, to: at + MODEL_PIECE });
      }
      worker.postMessage({ type: "model", name, bytes: model.buffer }, [model.buffer]);
    } else if (data.type === "done") {
      waiting.get(data.id)?.(data);
      waiting.delete(data.id);
    } else ready?.(data);
  };
  // A request from the app to the worker, and its answer back to the app.
  const passing = (type, off, count) => ({ payload }) => {
    const asked = performance.now();
    const values = Uint8Array.fromBase64(payload.values).buffer;
    const unpacked = performance.now();
    waiting.set(payload.id, (answer) => {
      if (!answer.bytes) invoke("reader_gpu", off);
      const sent = performance.now();
      invoke("reader_context", { id: payload.id, context: answer.bytes ? new Uint8Array(answer.bytes).toBase64() : null })
        .catch(() => {})
        .then(() => count(payload, { unpack: unpacked - asked, run: answer.ms ?? 0, back: performance.now() - sent, all: performance.now() - asked }));
    });
    worker.postMessage({ type, id: payload.id, count: payload.count, values }, [values]);
  };
  const convert = window.__TAURI__.core.convertFileSrc;
  const first = word();
  worker.postMessage({ type: "start", pretend, urls: { encoder: convert("encoder", "model"), segnet: convert("segnet", "model") } });
  const encoder = await first;
  if (encoder.type !== "ready") return `failed (${String(encoder.why).slice(0, 100)})`;
  const second = word();
  // The GPU's encoder only where it beats the app's own: a staff after
  // another there, against a staff on each fast core here (timed once on this
  // phone, a blank staff on one core; twice that, since the cores are slower
  // all at work and have the decoders to run as well).
  let cpu = null;
  try {
    cpu = JSON.parse(localStorage.getItem(CPU_STAFF_KEY) || "null");
    if (!cpu) {
      const [ms, fast] = await invoke("encoder_speed");
      cpu = { ms: Math.round(ms), fast };
      localStorage.setItem(CPU_STAFF_KEY, JSON.stringify(cpu));
    }
  } catch {}
  const gpuStaff = Math.min(...encoder.alone);
  const against = cpu ? `, the processor ${cpu.ms} ms on each of ${cpu.fast} fast cores` : "";
  const worthIt = pretend || !cpu || gpuStaff < (2 * cpu.ms) / cpu.fast;
  if (worthIt) await listen("reader-encode", passing("encode", { ready: false }, (_, t) => {
    gpuWork.staves++;
    gpuWork.unpack += t.unpack;
    gpuWork.encode += t.run;
    gpuWork.back += t.back;
    gpuWork.handOver += t.all;
  }));
  const said = `onnxruntime on ${pretend ? "the processor (a test)" : "WebGPU"}${encoder.fetched ? "" : " (model in pieces)"}, ready in ${Math.round(performance.now() - t0)} ms, ${encoder.bits}, a staff alone ${encoder.alone.join(", ")} ms${against}${worthIt ? "" : ": the processor reads the staves"}`;
  gpuWork.said = said + "; the staff finder not ready yet";
  const t1 = performance.now();
  const segnet = await second;
  // (only now: the worker answers nothing till it has done with the staff finder)
  if (worthIt) await invoke("reader_gpu", { ready: true });
  if (segnet.type !== "ready") return `${said}; the staff finder failed (${String(segnet.why).slice(0, 60)})`;
  await listen("reader-segment", passing("segment", { ready: false, segnet: true }, (payload, t) => {
    gpuWork.batches++;
    gpuWork.tiles += payload.count;
    gpuWork.segment += t.run;
    gpuWork.segmentAll += t.all;
  }));
  await invoke("reader_gpu", { ready: true, segnet: true });
  return `${said}; the staff finder in ${Math.round(performance.now() - t1)} ms more, ${segnet.bits}`;
}
// The app is told when the page is out of sight: a webview may stop its GPU
// there, and the app's own models read on.
// (Back in sight only once it has been for a second: Android shows the page to its
// webview for a moment now and then, to keep it from being frozen: MainActivity.kt, stir.)
let backInSight = null;
document.addEventListener("visibilitychange", () => {
  clearTimeout(backInSight);
  backInSight = null;
  const say = () => {
    backInSight = null;
    return invoke("page_hidden", { hidden: document.hidden }).catch(() => {});
  };
  if (document.hidden || IOS) say();
  else backInSight = setTimeout(say, 1000);
});

const per = (keys, n) => keys.map((k) => `${k} ${Math.round(gpuWork[k] / n)}`).join(", ");
const gpuLines = () => [
  ...(gpuWork.systems ? [gpuWork.systems] : []),
  `Encoder on the GPU: ${gpuWork.said || "not started"}`,
  ...(gpuWork.staves ? [`GPU staves: ${gpuWork.staves} so far, ${per(["encode", "unpack", "back", "handOver"], gpuWork.staves)} ms each`] : []),
  ...(gpuWork.batches ? [`GPU tiles: ${gpuWork.tiles} so far in ${gpuWork.batches} lots, ${per(["segment", "segmentAll"], gpuWork.batches)} ms a lot`] : []),
];

class NativeReader {
  // Whether the singer has allowed notices (Android), asking them first if
  // told to; and a notice that a score is ready, if the app is out of sight.
  static notices(ask) {
    return invoke("notices", { ask }).catch(() => false);
  }
  // Landscape view: the Android app turns the screen itself.
  static sideways(on) {
    invoke("sideways", { on }).catch(() => {});
  }
  // Pages read of the pages in all (iPhone: shown by the system while the read carries on out of sight).
  // step, as one begins: "finding" the systems or "reading" the notes.
  static progress(done, total, step) {
    invoke("read_progress", { done, total, step }).catch(() => {});
  }
  // Whether every page is handed over at the start of a read (app.js): iOS
  // stops this page when the singer leaves the app, and lets the app's own
  // reading go on (src/away.rs).
  static ahead = IOS;
  // Whether the read under way goes on out of sight.
  static readsOn() {
    return invoke("reads_on").catch(() => false);
  }
  static async ready(title) {
    while (backInSight) await new Promise((r) => setTimeout(r, 200)); // (no notice to someone who has just come back)
    invoke("read_ready", { title }).catch(() => {});
  }
  // A read under way, from its start to its end (Android: the app is kept going
  // between the reader's requests too, as when a photo of two pages is cut and
  // flattened here. The service stopped there couldn't be started again out of
  // sight, from Android 12 on).
  static hold(on) {
    if (!IOS) invoke("hold_read", { on }).catch(() => {});
  }
  // Why the app last closed, as Android has it (from Android 11; MainActivity.kt,
  // lastExit): { why, says, memoryMB, secsAgo }, or null.
  static async lastExit() {
    try {
      const { at, ...exit } = JSON.parse(await invoke("last_exit"));
      return { ...exit, secsAgo: Math.round((Date.now() - at) / 1000) };
    } catch {
      return null;
    }
  }
  // A line for a test run's log (prototype.log).
  static note(line) {
    invoke("note", { line }).catch(() => {});
  }
  onmessage = null;
  onerror = null;
  #stopped = false;
  #gpu = "";
  #unlisten = listen("reader-log", (e) => {
    // (how finding the systems went, again with each page read: a report carries only the log's last lines)
    if (/^Systems in /.test(e.payload)) gpuWork.systems = `Earlier: ${e.payload}`;
    this.#post({ type: "log", msg: e.payload });
  });

  #post(data) {
    if (!this.#stopped) this.onmessage?.({ data });
  }

  // Pages asked for together (data.ahead) are handed to the app first, one
  // after another, and then asked for by number: this page lets go of each
  // picture, and once all are handed over it isn't needed till they are read.
  #handing = Promise.resolve();
  get handed() {
    return this.#handing;
  }
  async #ask(command, what, data) {
    const t0 = performance.now();
    let size;
    const handOver = async () => {
      const body = await request(data);
      data.image = null;
      size = body.b64?.length ?? body.length;
      return data.ahead ? { handed: await invoke("reader_hand", body) } : body;
    };
    let asking;
    if (data.ahead) {
      const handing = this.#handing.then(handOver);
      this.#handing = handing.then(() => {}, () => {});
      asking = await handing;
      if (this.#stopped) throw new Error("stopped");
    } else asking = await handOver();
    const t1 = performance.now();
    const r = await invoke(command, asking);
    this.#post({ type: "log", msg: `Handed over (${what}): prepared in ${Math.round(t1 - t0)} ms, ${Math.round(size / 1e3)} kB, answered in ${Math.round(performance.now() - t1)} ms` });
    return r;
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
        beginGpuEncoder(() => {
          for (const msg of gpuLines()) this.#post({ type: "log", msg });
        });
        this.#post({ type: "ready", gpu: false });
      } else if (data.type === "tune") {
        this.#post({ type: "tuned", threads: null });
      } else if (data.type === "layout") {
        const r = await this.#ask("reader_layout", "layout", data);
        const classes = r.classes ? Uint8Array.from(atob(r.classes), (c) => c.charCodeAt(0)) : null;
        this.#post({ type: "result", id: data.id, ...JSON.parse(r.layout), classes });
      } else if (data.type === "recognise") {
        const r = await this.#ask("reader_recognise", "recognise", data);
        // (again after each page: a problem report carries only the log's last lines)
        if (this.#gpu) this.#post({ type: "log", msg: this.#gpu });
        this.#post({ type: "log", msg: openingLine() });
        for (const msg of gpuLines()) this.#post({ type: "log", msg });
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
// (A page loaded afresh is reading nothing yet.)
NativeReader.hold(false);
