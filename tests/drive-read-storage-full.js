// The photos can't be saved again (storage full) once a cover page has been left
// out of a scan of three: its progress isn't saved either until they are, or
// the music would be put with the wrong photos when the scan is next opened.
// Stopped there, the scan still has its three photos and no music against them;
// with storage back, the next page saves all of it.
// Run against http://localhost:8765/index.html.
const events = []; window.goatcounter = { count: (e) => events.push(e) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
await sleep(500);
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 10000, "scan screen");
$("scan-name").value = "Cover full";
const canvas = Object.assign(document.createElement("canvas"), { width: 1200, height: 1600 });
const ctx = canvas.getContext("2d");
ctx.fillStyle = "white"; ctx.fillRect(0, 0, 1200, 1600);
ctx.fillStyle = "black"; ctx.font = "40px sans-serif"; ctx.fillText("Cover page", 400, 800);
const cover = await new Promise((r) => canvas.toBlob(r, "image/png"));
const music = await (await fetch("/testdata/huron_0.png")).blob();
const dt = new DataTransfer();
dt.items.add(new File([cover], "cover.png", { type: "image/png" }));
for (const n of [0, 1, 2]) dt.items.add(new File([n ? await (await fetch(`/testdata/huron_${n}.png`)).blob() : music], `music${n}.png`, { type: "image/png" }));
$("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
await waitFor(() => !$("recognise").disabled && document.querySelectorAll("#pages img").length === 4, 20000, "pages added");
const opened = async () => (await (await import(`/db.js?at=${Math.random()}`)).all()).find((e) => e.title === "Cover full");
const of = (e) => ({ photos: e.images.length, pages: e.pages.length, read: e.pages.map((p) => (p ? 1 : 0)).join("") });
const r = {};
const put = IDBObjectStore.prototype.put;
let full = false, refused = 0;
IDBObjectStore.prototype.put = function (v) { if (full && this.name === "scores") { refused++; throw new DOMException("full", "QuotaExceededError"); } return put.call(this, v); };
$("recognise").click();
const carryOn = () => { if ($("check-done") && !$("check-done").hidden && $("check-done").onclick) $("check-done").click(); };
await waitFor(() => { carryOn(); return /Page \d of \d/.test($("status").textContent); }, 600000, "reading");
full = true;
await waitFor(() => refused > 0 && /Page 2 of 3/.test($("status").textContent), 600000, "the first page of music read, the cover left out");
await sleep(500);
r.whileFull = of(await opened());
r.refused = refused > 0;
full = false;
await waitFor(() => /Page 3 of 3/.test($("status").textContent), 600000, "the next page read");
await sleep(500);
r.storageBack = of(await opened());
await waitFor(() => !$("practice").hidden, 600000, "read done");
r.done = of(await opened());
const same = (x, photos, read) => x.photos === photos && x.pages === photos && x.read === read;
r.ok = r.refused && same(r.whileFull, 4, "0000") && same(r.storageBack, 3, "110") && same(r.done, 3, "111");
window.result = r;
