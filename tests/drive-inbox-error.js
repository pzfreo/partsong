// Safari can fail just looking in the shared-file inbox, on waking after hours
// in the background ("TypeError: Internal error", iPhone, Facebook's browser,
// 30 Nov). That isn't shown to the singer, at start or on coming back on screen,
// but is counted once ("inbox-look-failed (…): Internal error"). Launched by a
// share (?inbox), the singer is waiting for the file, so it is still said.
// A stand-in Cache Storage fails to open the inbox, and GoatCounter is caught,
// from before the page loads:
//   INIT_SCRIPT='const o = CacheStorage.prototype.open; CacheStorage.prototype.open = function (n) { return n === "partscanner-inbox" ? Promise.reject(new TypeError("Internal error")) : o.call(this, n); }; window.events = []; Object.defineProperty(window, "goatcounter", { value: Object.freeze({ count: (e) => events.push(e.path) }) })' CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-inbox-error.js
// and the same with http://localhost:8765/index.html?inbox
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const r = {};
r.launchedByShare = performance.getEntriesByType("navigation")[0].name.includes("?inbox");
r.failing = await caches.open("partscanner-inbox").then(() => false, (e) => e.message === "Internal error");
await sleep(1500);
r.toastAtStart = !$("error-toast").hidden && $("error-toast").textContent;
if (r.launchedByShare) {
  window.result = { ...r, ok: r.failing && /Couldn't open the shared file: Internal error/.test(r.toastAtStart) };
} else {
  document.dispatchEvent(new Event("visibilitychange")); // back on screen
  await sleep(1500);
  r.toastOnWaking = !$("error-toast").hidden && $("error-toast").textContent;
  r.counted = window.events.filter((e) => e.startsWith("inbox-look-failed"));
  r.home = !!document.querySelector("#library");
  window.result = { ...r, ok: r.failing && !r.toastAtStart && !r.toastOnWaking && r.home && r.counted.length === 1 && /Internal error$/.test(r.counted[0]) };
}
