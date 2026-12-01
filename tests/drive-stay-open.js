// Reading stops when the singer leaves the app, so Partsong asks them to keep
// it open: when it comes back on screen during a read (phones and tablets),
// and when a read restarts or gives up after the phone closed it in the
// background. Not for a restart on screen (memory). Once a visit, counted
// "stay-open (device): back | restarted | gave up".
//   CHROME_FLAGS="--mute-audio --host-resolver-rules=MAP gc.zgo.at ~NOTFOUND" node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-stay-open.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const seed = (resumes) => new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); const s = tx.objectStore("scores"); s.clear(); if (resumes != null) s.put({ id: "cut", title: "Cut off", created: 1, images: [], pages: [], pending: true, resumes }); tx.oncomplete = () => { q.result.close(); res(); }; }; });
// A launch in a frame: whether it asks, and what it counted.
const launch = async () => {
  const f = document.createElement("iframe");
  f.src = "/index.html";
  document.body.append(f);
  const events = [];
  const Reader = class { postMessage() {} terminate() {} };
  const stub = setInterval(() => { try { f.contentWindow.goatcounter = { count: (e) => events.push(e.path) }; f.contentWindow.Worker = Reader; } catch {} }, 5);
  await sleep(4000);
  clearInterval(stub);
  const shown = !f.contentDocument.getElementById("stay-open").hidden;
  const text = f.contentDocument.getElementById("stay-open-text").textContent;
  f.remove();
  return { shown, text, counted: events.filter((p) => p.startsWith("stay-open")) };
};
const r = {};
// (Set before each: a launch that reads on, on screen, clears it.)
localStorage.setItem("partsong-read-hidden", "1");
await seed(0); r.restartedAway = await launch();
localStorage.setItem("partsong-read-hidden", "1");
await seed(2); r.gaveUpAway = await launch();
localStorage.removeItem("partsong-read-hidden");
await seed(0); r.restartedOnScreen = await launch();
await seed(null);
// Back on screen while reading, here: hidden, then visible, twice.
const events = [];
window.goatcounter = { count: (e) => events.push(e.path) };
const d = document, $ = (id) => d.getElementById(id);
let state = "visible";
Object.defineProperty(d, "visibilityState", { get: () => state, configurable: true });
const flip = (s) => { state = s; d.dispatchEvent(new Event("visibilitychange")); };
$("back").click();
await sleep(300);
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 5000, "scan");
const png = await (await fetch("/testdata/huron_0.png")).blob();
const dt = new DataTransfer();
dt.items.add(new File([png], "page.png", { type: "image/png" }));
$("camera").files = dt.files;
$("camera").dispatchEvent(new Event("change"));
await waitFor(() => !$("recognise").disabled, 20000, "photo added");
$("recognise").click();
await sleep(500);
r.beforeLeaving = !$("stay-open").hidden;
// Not on the check screen, which is waiting for the singer.
$("systems-check").hidden = false;
flip("hidden"); await sleep(100); flip("visible"); await sleep(300);
r.onCheckScreen = !$("stay-open").hidden;
$("systems-check").hidden = true;
flip("hidden"); await sleep(100); flip("visible"); await sleep(300);
r.back = !$("stay-open").hidden;
$("stay-open-ok").click();
flip("hidden"); await sleep(100); flip("visible"); await sleep(300);
r.again = !$("stay-open").hidden;
r.backCounted = events.filter((p) => p.startsWith("stay-open"));
$("recognise").click(); // stop
window.result = {
  ...r,
  ok: r.restartedAway.shown && /: restarted$/.test(r.restartedAway.counted) && r.gaveUpAway.shown && /: gave up$/.test(r.gaveUpAway.counted) && /Tap the score/.test(r.gaveUpAway.text) && /starts again/.test(r.restartedAway.text)
    && !r.restartedOnScreen.shown && !r.beforeLeaving && !r.onCheckScreen && r.back && !r.again && r.backCounted.length === 1 && /: back$/.test(r.backCounted[0]),
};
