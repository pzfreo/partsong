// Zooming the music: a two-finger pinch on the pages zooms them (not the
// controls), and while playing the view follows the playhead across and down.
// Seeds testdata/huron_0..3. Upright, or sideways in landscape view:
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-zoom.js shot
//   LANDSCAPE=1 CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs ... (the same)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const idx = [0, 1, 2, 3];
const entry = {
  id: "zoom-test", title: "Zoom test", created: Date.now(), mine: 1,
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
await waitFor(() => d.querySelector(".photo-list .page img")?.complete, 10000, "photos");
await sleep(500);
if (innerWidth > innerHeight) { $("big").click(); await sleep(300); }
const r = {};
const f = $("follow"), list = $("photo-list");
const playW = () => $("play").getBoundingClientRect().width;
r.listBefore = Math.round(list.getBoundingClientRect().width);
r.playBefore = playW();
// Pinch out: two fingers from 60px apart to 150px apart, around the middle.
const cx = innerWidth / 2, cy = innerHeight / 3;
const touches = (gap) => [0, 1].map((i) => new Touch({ identifier: i, target: f, clientX: cx + (i ? gap : -gap) / 2, clientY: cy }));
const fire = (type, t) => f.dispatchEvent(new TouchEvent(type, { touches: t, targetTouches: t, changedTouches: t, bubbles: true, cancelable: true }));
fire("touchstart", touches(60));
for (let g = 70; g <= 150; g += 10) { fire("touchmove", touches(g)); await sleep(16); }
fire("touchend", []);
await sleep(300);
r.zoom = Number(list.dataset.zoom);
r.listAfter = Math.round(list.getBoundingClientRect().width);
r.playAfter = playW();
r.scrollsAcross = f.scrollWidth > f.clientWidth;
await shot(false);
// Play: the playhead stays in view across and down while bars go by.
$("from-bar").value = 20; $("from-bar").onchange();
$("tempo").value = 180; $("tempo").oninput();
$("play").click();
const tb = () => d.querySelector(".transport").getBoundingClientRect();
const seen = [];
for (let i = 0; i < 12; i++) {
  await sleep(700);
  const ph = [...d.querySelectorAll(".photo-list .playhead")].find((p) => p.style.display !== "none")?.getBoundingClientRect();
  const t = tb(), side = t.width < innerWidth / 2;
  const right = side ? t.left : innerWidth, bottom = side ? innerHeight : t.top;
  const note = [...d.querySelectorAll(".photo-list .note")].find((p) => p.style.display !== "none")?.getBoundingClientRect();
  seen.push({ bar: $("position").textContent, across: !!ph && ph.left >= 0 && ph.right <= right, down: !!note && note.top >= 0 && note.bottom <= bottom });
}
await shot(false);
$("play").click();
r.seen = seen;
// Allow a moment for the first smooth scroll after each jump.
r.followedAcross = seen.slice(1).filter((s) => s.across).length >= seen.length - 3;
r.followedDown = seen.slice(1).filter((s) => s.down).length >= seen.length - 3;
r.movedAcross = f.scrollLeft > 0;
$("back").click();
await sleep(400);
r.resetOnLeaving = !list.dataset.zoom && !list.style.width;
window.result = {
  ...r,
  ok: r.zoom > 2 && r.zoom <= 4 && r.listAfter > r.listBefore * 2 && r.playAfter === r.playBefore && r.scrollsAcross && r.movedAcross && r.followedAcross && r.followedDown && r.resetOnLeaving,
};
