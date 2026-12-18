// A reader that stops with no message (Linux Chrome, v377: "the music reader
// stopped (low memory?)" and nothing else) says in the report what stopped it:
// the kind of event, and whether the reader had started and how long before.
// A stand-in reader worker fires a bare error event once reading the notes.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 600 tests/drive-reader-stopped.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The read's page count is counted (GoatCounter, caught here): "read-pages (Mac): failed, 1 page".
const events = [];
window.goatcounter = { count: (e) => events.push(e.path) };
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label + " | " + $("status").textContent); };
// Reports go to a stand-in relay, caught here.
localStorage.setItem("partsong.relay", "http://relay.test");
const sent = [];
const realFetch = window.fetch;
window.fetch = (url, opts) => (String(url).startsWith("http://relay.test") ? (sent.push(JSON.parse(opts.body)), Promise.resolve(new Response("{}"))) : realFetch(url, opts));
// The second reader (the one for the notes) stops 3 s after it begins.
const Real = window.Worker;
let readers = 0;
window.Worker = class extends Real {
  constructor(url, opts) {
    super(url, opts);
    if (String(url).includes("omr-worker") && ++readers === 2) setTimeout(() => this.onerror?.(new Event("error")), 3000);
  }
};
await sleep(500);
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 10000, "scan");
const dt = new DataTransfer();
dt.items.add(new File([await (await fetch("/testdata/cam_0_exif1.jpg")).blob()], "p.jpg", { type: "image/jpeg" }));
$("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
await waitFor(() => !$("recognise").disabled, 60000, "pages added");
$("recognise").click();
await waitFor(() => !$("check-done").hidden || !$("read-step").hidden, 600000, "systems found"); // (the check: only when the systems differ)
if (!$("check-done").hidden) $("check-done").click();
await waitFor(() => sent.some((r) => r.kind === "read-failed"), 120000, "failure reported");
const r = sent.find((x) => x.kind === "read-failed");
const line = r.reader.split("\n").find((l) => / Reader stopped: /.test(l)) ?? null;
const pagesEvent = events.find((p) => p.startsWith("read-pages"));
window.result = { message: r.message, line, pagesEvent, ok: /^read-pages \(\w+\): failed, 1 page$/.test(pagesEvent ?? "") && /the music reader stopped/.test(r.message) && /^\d\d:\d\d:\d\d Reader stopped: Event, (not )?started, \d+ s after it began$/.test(line ?? "") };
