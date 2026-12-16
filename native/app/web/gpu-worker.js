// onnxruntime on WebGPU with homr's encoder and staff finder, for the app's
// reader (native-reader.js starts this and passes the app's requests on): in
// a worker so that loading the models and each run don't hold the page up.
import "./older-webview.js";

const ORT_URL = new URL("lib/onnxruntime-web@1.30.0/dist/", import.meta.url).href;
const STAFF = [1, 1, 256, 1280];
const CONTEXT_VALUES = 1280 * 512;
const WIN = 320;
let ort;
let provider;
const sessions = {};
const supplied = new Map(); // name -> the page's answer to "need"

// A model's bytes: from the app's own address for them (model://, raw bytes),
// else asked of the page, which gets them in pieces through the app.
async function model(name, url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), fetched: true };
  } catch {
    const bytes = await new Promise((resolve) => {
      supplied.set(name, resolve);
      postMessage({ type: "need", name });
    });
    return { bytes: new Uint8Array(bytes), fetched: false };
  }
}
// (the GPU or nothing: onnxruntime's own processor fallback is slower than the app's models)
const session = (bytes, more) => ort.InferenceSession.create(bytes, { executionProviders: [provider], graphOptimizationLevel: "all", ...more });

// The test picture: where there is ink (native/gpu16/make.py draws the same).
function picture(w, h, ink, paper) {
  const out = new Float32Array(w * h).fill(paper);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const top = 82 + (((x >> 6) * 5) % 9) * 8;
      const line = y >= 90 && y < 156 && (y - 90) % 16 < 2;
      const head = x % 64 >= 20 && x % 64 < 38 && y >= top && y < top + 14;
      const stem = x % 64 >= 36 && x % 64 < 38 && y >= top - 45 && y < top;
      if (line || head || stem) out[y * w + x] = ink;
    }
  }
  return out;
}
const testStaff = () => picture(STAFF[3], STAFF[2], -3, 1.19);
function testTiles() {
  const tile = picture(WIN, WIN, 20, 255);
  const tiles = new Float32Array(8 * 3 * tile.length);
  for (let i = 0; i < 24; i++) tiles.set(tile, i * tile.length);
  return tiles;
}

// A model on the GPU: in 16-bit numbers where the GPU has them (a third less
// time on a Mali phone), its weights made here from the 32-bit model's
// (native/gpu16). Only if it then answers the test picture as the 32-bit model
// does: a GPU that gets 16-bit sums wrong would read wrong notes and say nothing.
const bits = {}; // name -> "16-bit", or "32-bit" and why
// (onnxruntime's messages begin with where in its own source they come from)
const why = (e) => String(e?.message ?? e).replace(/^.*ERROR_MESSAGE:\s*(\/\S+\s*)?/s, "");
async function onGpu(name, bytes, right) {
  let small;
  try {
    if (provider !== "webgpu") throw new Error("a test");
    if (!(await navigator.gpu.requestAdapter())?.features.has("shader-f16")) throw new Error("the GPU has no 16-bit");
    if (!self.Float16Array) throw new Error("an older webview");
    const file = async (ending) => {
      const res = await fetch(new URL(`${name}16.${ending}`, import.meta.url));
      if (!res.ok) throw new Error(`${name}16.${ending}: ${res.status}`);
      return res;
    };
    const how = await (await file("json")).json();
    if (how.bytes !== bytes.length) throw new Error("made from another model");
    const weights = new Uint8Array(how.size);
    for (const [from, count, to, times] of how.weights) {
      const wide = new Float32Array(bytes.slice(from, from + count * 4).buffer);
      if (times) for (let i = 0; i < count; i++) wide[i] *= times;
      new Float16Array(weights.buffer, to, count).set(wide);
    }
    small = await session(new Uint8Array(await (await file("onnx")).arrayBuffer()), { externalData: [{ path: "weights", data: weights }] });
    const off = await right(small, how);
    if (off) throw new Error(off);
    bits[name] = "16-bit";
    return small;
  } catch (e) {
    await small?.release().catch(() => {});
    bits[name] = `32-bit (${why(e).slice(0, 80)})`;
    return session(bytes);
  }
}
// Whether the encoder's and the staff finder's answers are the known ones: "" or what's wrong.
async function encoderRight(s, how) {
  const { data } = await run(s, testStaff(), STAFF);
  const got = new Float16Array(data.buffer, data.byteOffset, data.length);
  if (got.length !== CONTEXT_VALUES) return "an answer of another size";
  let wrong = 0;
  let all = 0;
  how.known.forEach((v, i) => ((wrong += (got[i * how.every] - v) ** 2), (all += v * v)));
  const off = Math.sqrt(wrong / all); // (1% on a Mac's GPU)
  return off < 0.04 ? "" : `16-bit answers ${(100 * off).toFixed(1)}% off`; // (NaN too)
}
async function segnetRight(s, how) {
  const { data } = await run(s, testTiles(), [8, 3, WIN, WIN]);
  if (data.length !== 8 * WIN * WIN) return "an answer of another size";
  // (each of the eight tiles by itself; a Mac's GPU has 4 wrong, and one that
  // missed every notehead would have 140)
  let worst = 0;
  for (let k = 0; k < 8; k++) {
    let wrong = 0;
    for (let i = 0; i < how.known.length; i++) wrong += data[k * WIN * WIN + i * how.every] !== +how.known[i];
    worst = Math.max(worst, wrong);
  }
  return worst <= how.known.length / 300 ? "" : `${worst} of ${how.known.length} 16-bit answers wrong`;
}
async function run(s, values, dims) {
  const out = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", values, dims) }, [s.outputNames[0]]))[s.outputNames[0]];
  return { dims: out.dims, data: out.location === "cpu" || !out.location ? out.data : await out.getData() };
}

// A staff's image to its context (in 16-bit numbers where the GPU's are).
async function encode(values) {
  const { dims, data } = await run(sessions.encoder, values, STAFF);
  if (data.length !== CONTEXT_VALUES) throw new Error(`unexpected encoder output ${dims}`);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
}
// Tiles as the app sends them, a byte a pixel (they are grey), as the model takes them.
function colours(grey, count) {
  const plane = WIN * WIN;
  const tiles = new Float32Array(count * 3 * plane);
  for (let k = 0; k < count; k++) for (let c = 0; c < 3; c++) tiles.set(grey.subarray(k * plane, (k + 1) * plane), (k * 3 + c) * plane);
  return tiles;
}
// A batch of tiles to each tile's class map: the argmax over the classes
// (first on a tie, as numpy and the site's reader).
async function segment(values, count) {
  const { dims, data } = await run(sessions.segnet, values, [count, 3, WIN, WIN]);
  const plane = WIN * WIN;
  // (the 16-bit model has worked the classes out itself)
  if (dims.length === 3 && data.length === count * plane) return Uint8Array.from(data);
  const classes = dims[1];
  if (data.length !== count * classes * plane) throw new Error(`unexpected staff finder output ${dims}`);
  const maps = new Uint8Array(count * plane);
  for (let k = 0; k < count; k++) {
    const base = k * classes * plane;
    for (let i = 0; i < plane; i++) {
      let best = 0;
      let v = data[base + i];
      for (let c = 1; c < classes; c++) {
        const x = data[base + c * plane + i];
        if (x > v) (v = x), (best = c);
      }
      maps[k * plane + i] = best;
    }
  }
  return maps;
}

async function start({ pretend, urls }) {
  provider = pretend ? "wasm" : "webgpu";
  try {
    ort = await import(ORT_URL + "ort.webgpu.min.mjs");
    ort.env.wasm.wasmPaths = ORT_URL;
    ort.env.wasm.numThreads = 1;
    const m = await model("encoder", urls.encoder);
    sessions.encoder = await onGpu("encoder", m.bytes, encoderRight);
    // What a staff takes with nothing else going on (the first sets the GPU up), for the log.
    const alone = [];
    for (let i = 0; i < (pretend ? 1 : 3); i++) {
      const t = performance.now();
      await encode(testStaff());
      alone.push(Math.round(performance.now() - t));
    }
    postMessage({ type: "ready", which: "encoder", alone, fetched: m.fetched, bits: bits.encoder });
  } catch (e) {
    return postMessage({ type: "failed", which: "encoder", why: why(e) });
  }
  try {
    sessions.segnet = await onGpu("segnet", (await model("segnet", urls.segnet)).bytes, segnetRight);
    if (!pretend) await segment(testTiles(), 8); // (sets the GPU up)
    postMessage({ type: "ready", which: "segnet", bits: bits.segnet });
  } catch (e) {
    postMessage({ type: "failed", which: "segnet", why: why(e) });
  }
}

// One thing at a time, in the order asked.
// After one that failed (a GPU that was lost) the rest are answered at once:
// the app's own models do them, and another run might never end.
let last = Promise.resolve();
const broken = {}; // "encode" or "segment" -> why
onmessage = ({ data }) => {
  if (data.type === "model") return supplied.get(data.name)?.(data.bytes);
  last = last.then(async () => {
    if (data.type === "start") return start(data);
    if (broken[data.type]) return postMessage({ type: "done", id: data.id, why: broken[data.type] });
    try {
      const t = performance.now();
      const bytes = data.type === "encode" ? await encode(new Float32Array(data.values)) : await segment(colours(new Uint8Array(data.values), data.count), data.count);
      postMessage({ type: "done", id: data.id, bytes: bytes.buffer, ms: performance.now() - t }, [bytes.buffer]);
    } catch (e) {
      broken[data.type] = why(e);
      postMessage({ type: "done", id: data.id, why: broken[data.type] });
    }
  });
};
