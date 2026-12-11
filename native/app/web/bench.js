// The prototype's page: draws each page of a PDF (pdf.js, as on the site) or a
// photo to a PNG, and hands it to the native reader. Shows what each took.
import "./older-webview.js";
const { invoke } = window.__TAURI__.core;
const PDFJS = new URL("lib/pdfjs-dist@6.4.299/", import.meta.url).href;
const TARGET_WIDTH = 2480; // as pdf-pages.js on the site
const MAX_SIDE = 4200;
const $ = (id) => document.getElementById(id);
let autorun = false;
const note = (line) => invoke("note", { line });
const status = (text) => (($("status").textContent = text), note(text));

async function pdfPages(bytes, onPage) {
  const lib = await import(PDFJS + "build/pdf.min.mjs");
  lib.GlobalWorkerOptions.workerSrc = PDFJS + "build/pdf.worker.min.mjs"; // (prepare.sh: with older-webview.js first)
  const task = lib.getDocument({ data: bytes, wasmUrl: PDFJS + "wasm/" });
  try {
    const doc = await task.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(TARGET_WIDTH / base.width, MAX_SIDE / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: "#ffffff" }).promise;
      page.cleanup();
      const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
      canvas.width = canvas.height = 0;
      await onPage(blob, n, doc.numPages);
    }
  } finally {
    task.destroy();
  }
}

// A photo as a PNG no bigger than the site sends its reader.
async function photoPage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  canvas.width = canvas.height = 0;
  return blob;
}

function busy(on) {
  $("sample").disabled = on;
  $("file").disabled = on;
  $("pick").classList.toggle("off", on);
}

async function read(name, bytes, isPdf, file) {
  busy(true);
  $("rows").textContent = "";
  for (const id of ["total", "staves", "notes", "peak"]) $(id).textContent = "";
  const sum = { seconds: 0, staves: 0, notes: 0, peak: 0, failed: 0 };
  const t0 = performance.now();
  try {
    status("Loading the reader…");
    const [ms, mb] = await invoke("load_models");
    note(`models: ${Math.round(ms)} ms, app holds ${Math.round(mb)} MB`);
    const onPage = async (blob, n, of) => {
      status(`Reading ${name}: page ${n} of ${of}…`);
      const row = $("rows").insertRow();
      row.insertCell().textContent = n;
      try {
        const r = await invoke("read_page", new Uint8Array(await blob.arrayBuffer()));
        const notes = (r.musicxml.match(/<note[ >]/g) || []).length;
        for (const v of [r.seconds.toFixed(1), r.staves, notes, Math.round(r.peak_mb)]) row.insertCell().textContent = v;
        sum.seconds += r.seconds;
        sum.staves += r.staves;
        sum.notes += notes;
        sum.peak = Math.max(sum.peak, r.peak_mb);
        note(`page ${n}/${of}: ${r.width}x${r.height} ${r.seconds.toFixed(1)} s (decode ${Math.round(r.decode_ms)}, open ${Math.round(r.open_ms)}, segnet ${Math.round(r.segnet_ms)} on ${r.threads} threads over ${r.tiles} tiles, layout ${Math.round(r.layout_ms)}, staves ${Math.round(r.transformer_ms)} ms: encoder ${Math.round(r.encoder_ms)} + decoder ${Math.round(r.decoder_ms)} over the threads, ${r.one_by_one} one by one) ${r.staves} staves ${notes} notes, peak ${Math.round(r.peak_mb)} MB, after ${Math.round(r.footprint_mb)} MB`);
      } catch (e) {
        sum.failed++;
        const cell = row.insertCell();
        cell.colSpan = 4;
        cell.className = "err";
        cell.textContent = String(e);
        note(`page ${n}/${of} failed: ${e}`);
      }
    };
    if (isPdf) await pdfPages(bytes, onPage);
    else await onPage(await photoPage(file), 1, 1);
    $("total").textContent = sum.seconds.toFixed(1);
    $("staves").textContent = sum.staves;
    $("notes").textContent = sum.notes;
    $("peak").textContent = Math.round(sum.peak);
    status(`Done: ${name} in ${((performance.now() - t0) / 1000).toFixed(1)} s (reading ${sum.seconds.toFixed(1)} s), ${sum.notes} notes, peak ${Math.round(sum.peak)} MB${sum.failed ? `, ${sum.failed} page(s) failed` : ""}`);
  } catch (e) {
    status(`Failed: ${e}`);
  }
  busy(false);
}

const readSample = async () => read("the sample", new Uint8Array(await (await fetch("samples/tallis-if-ye-love-me.pdf")).arrayBuffer()), true);
$("sample").onclick = readSample;
$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = String.fromCharCode(...bytes.subarray(0, 1024)).includes("%PDF-");
  await read(file.name, bytes, isPdf, file);
};

autorun = await note("page loaded");
if (autorun) {
  await readSample();
  await note("AUTORUN DONE");
}
