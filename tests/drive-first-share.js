// Is Partsong spreading to new choirs? A device's first share of a score is
// counted once, by how the device came: "first-share: came by a share" (a
// shared link or score on its first day), "came on its own", or "device from
// before" (first seen before 1 Dec 2026, how it came isn't known). Later
// shares aren't counted again. A stand-in relay takes the upload, and the
// share sheet is caught. GoatCounter is kept out so the stand-in counts:
//   CHROME_FLAGS="--mute-audio --host-resolver-rules=MAP gc.zgo.at ~NOTFOUND" node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-first-share.js
new MutationObserver(() => { if (!document.getElementById("rights").hidden) document.getElementById("rights-yes").click(); }).observe(document.getElementById("rights"), { attributes: true });
const events = [];
const stub = { count: (e) => events.push(e.path) };
setInterval(() => (window.goatcounter = stub), 20);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
localStorage.setItem("partsong.relay", "http://relay.test");
const realFetch = window.fetch;
window.fetch = (url, opts) => (String(url).startsWith("http://relay.test") ? Promise.resolve(new Response("{}")) : realFetch(url, opts));
Object.defineProperty(navigator, "userAgentData", { value: { mobile: true }, configurable: true });
navigator.canShare = () => true;
let shared = 0;
navigator.share = async () => { shared++; };
const idb = (fn) => new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); fn(tx.objectStore("scores")); tx.oncomplete = res; }; });
const pages = [await (await fetch("/testdata/huron_0.musicxml")).text()];
const r = {};
await sleep(1500); // the day is counted at start
// A share link opened on the first day (one the relay can't supply) marks the device.
location.hash = "#s=nothing";
await waitFor(() => events.some((p) => p.endsWith("shared link opened")), 10000, "link opened");
r.marked = localStorage.getItem("partsong-came-by-share");
$("import-no")?.click();
// Each share is of a different score, so it isn't a link reused.
let n = 0;
const shareOne = async () => {
  const id = `fs-${++n}`;
  await idb((s) => s.put({ id, title: `First share ${n}`, created: n, pages, images: [] }));
  const before = shared;
  $("new-scan").click(); history.back(); await sleep(400);
  await waitFor(() => document.querySelector(`#library li[data-id="${id}"] button`), 5000, "library").then((b) => b.click());
  await waitFor(() => !$("practice").hidden, 20000, "practice");
  $("share-score").click();
  await waitFor(() => shared > before, 30000, "shared");
  await sleep(300);
  return events.filter((p) => p.startsWith("first-share"));
};
const today = new Date().toLocaleDateString("en-CA");
r.byShare = await shareOne();
r.again = await shareOne();
localStorage.removeItem("partsong-shared-once");
localStorage.removeItem("partsong-came-by-share");
events.length = 0;
r.onItsOwn = await shareOne();
localStorage.removeItem("partsong-shared-once");
localStorage.setItem("partsong-use-days", JSON.stringify({ first: "2026-11-20", last: today, days: 4 }));
events.length = 0;
r.before = await shareOne();
const is = (list, how) => list.length === 1 && list[0] === `first-share: ${how}`;
window.result = { ...r, ok: r.marked === "1" && is(r.byShare, "came by a share") && is(r.again, "came by a share") && is(r.onItsOwn, "came on its own") && is(r.before, "device from before") };
