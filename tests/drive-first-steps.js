// A new device's first day is counted step by step before a read, each step
// once a visit ("first-day (iPad): scan music", ...): where newcomers stop.
// Taps go to the labels round the file inputs, as a finger's does. Stop still
// stops. A device on a later day counts none, nor one that has read a score. GoatCounter is caught from before the
// page loads:
//   INIT_SCRIPT='window.events = []; Object.defineProperty(window, "goatcounter", { value: Object.freeze({ count: (e) => events.push(e.path) }) })' CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-first-steps.js
// and with one of these added to the start of INIT_SCRIPT, a device on its 2nd
// day, and one that has read a score today:
//   localStorage.setItem("partsong-use-days", '{"first":"2026-11-01","last":"2026-11-01","days":1}');
//   localStorage.setItem("partsong-reads", "1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const d = document, $ = (id) => d.getElementById(id);
await sleep(1500); // the day is counted at start
const later = JSON.parse(localStorage.getItem("partsong-use-days") || "{}").days > 1 || localStorage.getItem("partsong-reads") === "1";
$("back").click();
await sleep(300);
// A tap on a file input's label clicks the input; a made-up click opens no picker.
const tap = (id) => ($(id).closest("label") ?? $(id)).dispatchEvent(new MouseEvent("click", { bubbles: true }));
tap("open-xml");
tap("open-musicxml");
tap("new-scan");
await waitFor(() => !$("scan").hidden, 5000, "scan");
tap("gallery");
tap("camera");
tap("camera");
const png = await (await fetch("/testdata/huron_0.png")).blob();
const dt = new DataTransfer();
dt.items.add(new File([png], "page.png", { type: "image/png" }));
$("camera").files = dt.files;
$("camera").dispatchEvent(new Event("change"));
await waitFor(() => !$("recognise").disabled, 20000, "photo added");
$("recognise").click();
await sleep(1700); // (a second tap within 1.5 s is taken as a slip, not Stop)
const reading = $("recognise").textContent;
$("recognise").click(); // stop
await waitFor(() => $("recognise").textContent === "Read music", 10000, "stopped");
const steps = events.filter((e) => e.startsWith("first-day"));
const want = ["open PDF", "open MusicXML", "scan music", "images picker opened", "camera opened", "photo taken", "read music"];
window.result = { later, reading, steps, ok: /stop/i.test(reading) && (later ? steps.length === 0 : JSON.stringify(steps.map((s) => s.split(": ")[1])) === JSON.stringify(want)) };
