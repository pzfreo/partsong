// A new photo of a doubtful page, when it goes wrong: with no music on it the
// saved score keeps the page it had; while the score is locked, or another is
// being read, it isn't taken. A page turned twice quickly is turned twice, and
// Read music waits for it. A flattener that hangs holds up one photo, not all.
// Run against http://localhost:8765/index.html (testdata/flatten, testdata/tallis_*).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return; await sleep(50); } throw new Error("timeout waiting for " + label + " | " + $("status")?.textContent); };
const db = await import("/db.js");
const pic = async (n) => (await fetch("/testdata/flatten/" + n)).blob();
const xml = async (n) => (await fetch(`/testdata/tallis_${n}.musicxml`)).text();
const put = (input, ...blobs) => { const dt = new DataTransfer(); for (const b of blobs) dt.items.add(new File([b], "x.jpg", { type: "image/jpeg" })); input.files = dt.files; input.dispatchEvent(new Event("change")); };
const clean = await pic("snow6-clean.jpg");
const c = new OffscreenCanvas(3024, 4032);
const g = c.getContext("2d");
g.fillStyle = "#b9a58a";
g.fillRect(0, 0, 3024, 4032);
const blank = await c.convertToBlob({ type: "image/jpeg" });
const r = {};

const id = crypto.randomUUID();
await db.put({ id, title: "Seeded", created: Date.now(), images: [clean, clean, clean], pages: [await xml(0), await xml(1), await xml(2)], pending: false, resumes: 0, doubts: [1, 2], tempo: 80, others: 25, layout: 99 });
const open = async () => {
  const row = () => [...document.querySelectorAll("#library li button")].find((x) => /Seeded/.test(x.textContent));
  await waitFor(row, 10000, "the library");
  row().click();
  await waitFor(() => !$("practice").hidden, 10000, "the score");
  await sleep(300);
};
const note = () => ($("doubt-note").hidden ? "" : $("doubt-note").textContent);

// A page turned twice, the second tap before the first is flattened; Read music waits.
$("new-scan").click();
await sleep(300);
put($("gallery"), await pic("snow6-careless.jpg"));
await waitFor(() => !$("recognise").disabled, 60000, "the photo added");
const size = async () => { const i = document.querySelector("#pages li img"); await i.decode(); return i.naturalWidth > i.naturalHeight ? "wide" : "tall"; };
r.turned = [await size()];
for (const gap of [150, 400]) {
  document.querySelector("#pages .rotate").click();
  r.readWaits = $("recognise").disabled;
  await sleep(gap);
  document.querySelector("#pages .rotate").click();
  await waitFor(() => !$("recognise").disabled, 60000, "the page turned");
  await sleep(300);
  r.turned.push(await size());
}
document.querySelector("#pages .rotate").click();
await waitFor(() => !$("recognise").disabled, 60000, "the page turned");
r.turned.push(await size());

// A new photo with no music on it: the score as it was.
history.back();
await sleep(500);
await open();
r.note = note();
put($("doubt-note").querySelector("input"), blank);
r.preparing = note();
await waitFor(() => !$("scan").hidden, 30000, "reading");
await waitFor(() => $("scan").classList.contains("reading"), 10000, "reading");
await waitFor(() => !$("scan").classList.contains("reading"), 300000, "the read to end");
await sleep(500);
r.said = $("status").textContent;
const e = await db.get(id);
r.kept = { images: e.images.length, music: e.pages.filter(Boolean).length, doubts: e.doubts };
await shot();

// Another score being read: said, and the photo isn't taken.
const Real = window.Worker;
let hung = 0;
window.Worker = function (u, o) { if (!String(u).includes("flatten")) return new Real(u, o); hung++; return { postMessage() {}, terminate() {} }; };
history.back();
await sleep(500);
$("new-scan").click();
await sleep(300);
const t = performance.now();
put($("gallery"), clean, clean, clean);
await waitFor(() => !$("recognise").disabled, 100000, "the photos added");
r.hung = { workers: hung, seconds: Math.round((performance.now() - t) / 1000), pages: document.querySelectorAll("#pages li:not(.coming)").length };
window.Worker = Real;
$("recognise").click();
await sleep(1500);
history.back();
await sleep(500);
await open();
const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
$("doubt-note").querySelector("input").dispatchEvent(tap);
r.reading = { stopped: tap.defaultPrevented, toast: $("toast").hidden ? "" : $("toast").textContent };

// Locked: no new photo offered; unlocked, offered again.
$("lock").click();
r.locked = { note: note(), inputs: $("doubt-note").querySelectorAll("input").length };
await shot();
$("lock").click();
r.unlocked = $("doubt-note").querySelectorAll("input").length;
r.ok = r.turned.join() === "tall,tall,tall,wide" && r.readWaits && /^2 pages may/.test(r.note) && /^Getting/.test(r.preparing) &&
  /new photo of page 2, so the score is as it was/.test(r.said) && r.kept.images === 3 && r.kept.music === 3 && r.kept.doubts.join() === "1,2" &&
  r.hung.workers === 1 && r.hung.pages === 3 && r.reading.stopped && /being read/.test(r.reading.toast) &&
  /^Pages 2 and 3 may/.test(r.locked.note) && r.locked.inputs === 0 && r.unlocked === 2;
window.result = r;
