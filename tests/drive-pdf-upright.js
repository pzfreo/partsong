// A scanned PDF's pages are kept the way up the PDF draws them, not turned by
// the photo check: testdata/apple-tree.pdf (two hymnbook pages, scanned upright,
// the spine's shadow down one side) was judged sideways, turned, and "doesn't
// look like sheet music" (v376). Each page stays upright and the music reads.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 500 tests/drive-pdf-upright.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const r = {};
$("new-scan").click();
const pdf = new File([await (await fetch("/testdata/apple-tree.pdf")).blob()], "apple tree.pdf", { type: "application/pdf" });
const dt = new DataTransfer(); dt.items.add(pdf);
$("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
const imgs = () => [...document.querySelectorAll("#pages img")];
await waitFor(() => imgs().length === 2 && imgs().every((i) => i.complete && i.naturalWidth), 60000, "2 pdf pages");
r.pages = imgs().length;
r.sizes = imgs().map((i) => `${i.naturalWidth}x${i.naturalHeight}`);
r.name = $("scan-name").value;
r.status = $("status").textContent;
await shot(false);
$("recognise").click();
await waitFor(() => !$("practice").hidden || /look like sheet music|couldn.t/i.test($("status").textContent), 400000, "recognition"); r.after = $("status").textContent.slice(0, 200);
r.title = $("title").value;
r.bars = $("to-bar").value;
r.lines = [...document.querySelectorAll("#lines .pick span:first-of-type")].map((s) => s.textContent);
r.follow = !$("follow").hidden;
window.result = { ...r, ok: r.sizes.every((s) => { const [w, h] = s.split("x").map(Number); return h > w; }) && Number(r.bars) > 30 && r.follow };
