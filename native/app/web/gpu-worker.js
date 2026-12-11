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
const session = (bytes) => ort.InferenceSession.create(bytes, { executionProviders: [provider], graphOptimizationLevel: "all" });
async function run(s, values, dims) {
  const out = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", values, dims) }, [s.outputNames[0]]))[s.outputNames[0]];
  return { dims: out.dims, data: out.location === "cpu" || !out.location ? out.data : await out.getData() };
}

// A staff's image to its context.
async function encode(values) {
  const { dims, data } = await run(sessions.encoder, values, STAFF);
  if (data.length !== CONTEXT_VALUES) throw new Error(`unexpected encoder output ${dims}`);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
}
// A batch of tiles to each tile's class map: the argmax over the classes
// (first on a tie, as numpy and the site's reader).
async function segment(values, count) {
  const { dims, data } = await run(sessions.segnet, values, [count, 3, WIN, WIN]);
  const classes = dims[1];
  const plane = WIN * WIN;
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
    sessions.encoder = await session(m.bytes);
    // What a staff takes with nothing else going on (a blank one; the first sets the GPU up), for the log.
    const alone = [];
    for (let i = 0; i < (pretend ? 1 : 3); i++) {
      const t = performance.now();
      await encode(new Float32Array(STAFF[2] * STAFF[3]));
      alone.push(Math.round(performance.now() - t));
    }
    postMessage({ type: "ready", which: "encoder", alone, fetched: m.fetched });
  } catch (e) {
    return postMessage({ type: "failed", which: "encoder", why: e.message });
  }
  try {
    sessions.segnet = await session((await model("segnet", urls.segnet)).bytes);
    if (!pretend) await segment(new Float32Array(8 * 3 * WIN * WIN), 8); // (sets the GPU up)
    postMessage({ type: "ready", which: "segnet" });
  } catch (e) {
    postMessage({ type: "failed", which: "segnet", why: e.message });
  }
}

// One thing at a time, in the order asked.
let last = Promise.resolve();
onmessage = ({ data }) => {
  if (data.type === "model") return supplied.get(data.name)?.(data.bytes);
  last = last.then(async () => {
    if (data.type === "start") return start(data);
    try {
      const t = performance.now();
      const values = new Float32Array(data.values);
      const bytes = data.type === "encode" ? await encode(values) : await segment(values, data.count);
      postMessage({ type: "done", id: data.id, bytes: bytes.buffer, ms: performance.now() - t }, [bytes.buffer]);
    } catch (e) {
      postMessage({ type: "done", id: data.id, why: e.message });
    }
  });
};
