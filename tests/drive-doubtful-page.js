// A curled photo is laid flat as it's added (flatten.js), one taken well is
// kept as it was; a page whose staves don't agree on the bars is said to be
// doubtful when the score opens, and a new photo takes its place: only that
// page is read again, and the warning goes.
// Run against http://localhost:8765/index.html (testdata/flatten: The Snow, simulated photos).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label + " | " + $("status")?.textContent + " | " + $("page-status")?.textContent); };
const file = async (name) => new File([await (await fetch("/testdata/flatten/" + name)).blob()], name, { type: "image/jpeg" });
const put = (input, files) => { const dt = new DataTransfer(); for (const f of files) dt.items.add(f); input.files = dt.files; input.dispatchEvent(new Event("change")); };
const size = async (img) => { await img.decode(); return `${img.naturalWidth}x${img.naturalHeight}`; };
const counts = [];
window.goatcounter = { count: (c) => counts.push(c.path) };
const read = async () => {
  const end = Date.now() + 900000;
  while ($("practice").hidden && Date.now() < end) {
    if (!$("check-done").hidden && !$("systems-check").hidden) $("check-done").click();
    await sleep(200);
  }
  await sleep(1500);
};
const r = {};
await sleep(500);
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 10000, "scan");
const t = performance.now();
put($("gallery"), [await file("snow6-clean.jpg"), await file("snow6-careless.jpg")]);
await waitFor(() => document.querySelectorAll("#pages li:not(.coming)").length === 2 && !$("recognise").disabled, 60000, "photos added");
r.addedMs = Math.round(performance.now() - t);
r.sizes = [];
for (const img of document.querySelectorAll("#pages li img")) r.sizes.push(await size(img));
await shot();
$("recognise").click();
await read();
const note = () => ($("doubt-note").hidden ? "" : $("doubt-note").textContent);
r.note = note();
r.paneNote = $("doubt-note-pane").hidden ? "" : $("doubt-note-pane").textContent;
r.bars = $("to-bar").value;
await shot();
$("panel-close").click();
await sleep(500);
await shot();
if (r.note) {
  put($("doubt-note").querySelector("input"), [await file("snow6-clean.jpg")]);
  await waitFor(() => $("practice").hidden, 30000, "reading again");
  await read();
  r.noteAfter = note();
  r.barsAfter = $("to-bar").value;
  await shot();
}
r.counts = counts.filter((c) => /photo-shape|pages-doubtful/.test(c));
r.ok = r.sizes[0] === "3024x4032" && r.sizes[1] !== "3024x4032" && /^Page 2 may/.test(r.note) && r.paneNote === r.note && r.noteAfter === "" && r.barsAfter === "16";
window.result = r;
