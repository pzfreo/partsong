// Switching to another app pauses playback, and Play carries on from there.
// While playing the screen is kept on (so a dimming phone doesn't pause it).
// Seeds testdata/huron_0..3; the page being hidden is stood in for.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-pause-hidden.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const idx = [0, 1, 2, 3];
const entry = {
  id: "hide-test", title: "Hide test", created: Date.now(), mine: 1, played: true,
  pages: await Promise.all(idx.map((i) => fetch(`/testdata/huron_${i}.musicxml`).then((r) => r.text()))),
  images: await Promise.all(idx.map((i) => fetch(`/testdata/huron_${i}.png`).then((r) => r.blob()))),
};
await new Promise((res, rej) => {
  const q = indexedDB.open("partscanner", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" });
  q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); tx.objectStore("scores").put(entry); tx.oncomplete = res; tx.onerror = rej; };
});
const d = document, $ = (id) => d.getElementById(id);
$("back").click();
await waitFor(() => d.querySelector("#library button"), 20000, "library");
d.querySelector("#library button").click();
await sleep(1500);
const bar = () => Number($("position").textContent.replace(/\D/g, ""));
const hidden = (h) => {
  Object.defineProperty(d, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
  d.dispatchEvent(new Event("visibilitychange"));
};
const r = {};
// A stand-in screen wake lock: held while playing, let go on pausing.
const locks = { held: 0, requested: 0 };
Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => { locks.requested++; locks.held++; return { release: async () => { locks.held--; } }; } } });
$("tempo").value = 180; $("tempo").oninput();
$("play").click();
await sleep(2000);
r.awakeWhilePlaying = locks.held === 1;
hidden(true);
r.pausedAt = bar();
r.stopped = !$("play").classList.contains("playing");
await sleep(1500);
r.held = bar() === r.pausedAt;
r.letGo = locks.held === 0;
hidden(false);
await sleep(500);
r.stillPaused = !$("play").classList.contains("playing");
$("play").click();
await sleep(1500);
r.carriedOn = bar() >= r.pausedAt && $("play").classList.contains("playing");
$("play").click();
window.result = { ...r, ok: r.pausedAt > 1 && r.awakeWhilePlaying && r.letGo && r.stopped && r.held && r.stillPaused && r.carriedOn };
