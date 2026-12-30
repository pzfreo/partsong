// A reader whose file doesn't load (an iPad, 29 Dec: a bare error event at once,
// four times running, shown as "low memory?"): the singer is told to reload, the
// scan is kept with its page, and the problem record says what fetching the file
// gives. Trying again in the same page sends another, and reads nothing. With
// storage full by then, the scan kept from before is still the one to tap; and a
// page reloaded before the file has answered sends its record as it goes.
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label + " | " + $("status").textContent); };
const db = await import("/db.js");
localStorage.setItem("partsong.relay", "http://relay.test");
const sent = [];
const realFetch = window.fetch;
let hang = false; // the reader's file never answers
window.fetch = (url, opts) => hang && String(url).includes("omr-worker") ? new Promise(() => {}) : (String(url).startsWith("http://relay.test") ? (sent.push(JSON.parse(opts.body)), Promise.resolve(new Response("{}"))) : realFetch(url, opts));
// The browser's own failure: a file that isn't there.
const Real = window.Worker;
window.Worker = class extends Real {
  constructor(url, opts) { super(String(url).includes("omr-worker") ? "/not-here.js" : url, opts); }
};
await sleep(500);
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 10000, "scan");
const c = new OffscreenCanvas(1200, 1600), x = c.getContext("2d");
x.fillStyle = "#fff"; x.fillRect(0, 0, 1200, 1600); x.fillStyle = "#000";
for (let s = 0; s < 6; s++) for (let l = 0; l < 5; l++) x.fillRect(100, 150 + s * 230 + l * 16, 1000, 2);
const dt = new DataTransfer();
dt.items.add(new File([await c.convertToBlob({ type: "image/jpeg" })], "p.jpg", { type: "image/jpeg" }));
$("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
await waitFor(() => !$("recognise").disabled, 30000, "page added");
const failed = () => sent.filter((r) => r.kind === "read-failed");
$("recognise").click();
await waitFor(() => failed().length === 1, 20000, "first record");
const said = $("status").textContent;
await waitFor(() => !$("recognise").disabled, 10000, "able to try again");
const put = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function () { throw new DOMException("full", "QuotaExceededError"); };
hang = true;
$("status").textContent = "";
$("recognise").click();
await waitFor(() => /couldn't start/.test($("status").textContent), 20000, "said again");
const again = $("status").textContent;
await sleep(300);
const early = failed().length;
dispatchEvent(new Event("pagehide"));
await sleep(50);
IDBObjectStore.prototype.put = put;
const [r, gone] = failed(), kept = await db.all();
window.result = { said, again, early, gone: gone?.detail.file, message: r.message, file: r.detail.file, reader: r.reader, kept: kept.map((e) => ({ pending: !!e.pending, stopped: e.stopped, images: e.images?.length })),
  ok: /The music reader couldn't start\.\s*Reload the page/.test(said) && /its pages are kept/.test(said) && !/memory/i.test(said) && r.message === "the music reader didn't start" &&
    r.detail.file?.status === 200 && r.detail.file.bytes > 10000 && r.detail.file.online === true && r.detail.file.controlled === false && kept.length === 1 && !!kept[0].pending && kept[0].images?.length === 1 &&
    /its pages are kept/.test(again) && early === 1 && gone?.detail.file.fetch === "not done when the page went" };
