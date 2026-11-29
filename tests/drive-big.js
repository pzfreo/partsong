// Landscape view: the button hides the header and title, lets the music fill the
// width, keeps the playing bar in view, and turns off on leaving the score.
// Seeds testdata/huron_0..3. Shots before and after; try a phone held sideways:
//   LANDSCAPE=1 CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-big.js shot
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const idx = [0, 1, 2, 3];
const entry = {
  id: "big-test", title: "Big test", created: Date.now(), mine: 1,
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
const r = {};
const img = () => d.querySelector(".photo-list .page img").getBoundingClientRect().width;
r.widthBefore = Math.round(img());
await shot(false);
$("big").click();
await sleep(300);
r.pressed = $("big").getAttribute("aria-pressed");
r.headerHidden = d.querySelector("header").offsetHeight === 0;
r.titleHidden = d.querySelector(".title-row").offsetHeight === 0;
r.widthAfter = Math.round(img());
r.fillsWidth = r.widthAfter >= innerWidth - (innerWidth > innerHeight ? 80 : 12); // less the controls, sideways
// Play into the second page: the playing bar stays between the top and the bar.
$("from-bar").value = 20; $("from-bar").onchange();
$("tempo").value = 180; $("tempo").oninput();
$("play").click();
await sleep(4000);
// All of the bar, or, where it's taller than the space, the singer's note.
const shown = (sel) => [...d.querySelectorAll(sel)].find((b) => b.style.display !== "none")?.getBoundingClientRect();
const tb = d.querySelector(".transport").getBoundingClientRect();
r.side = tb.width < innerWidth / 2; // controls down the side
const space = r.side ? innerHeight : tb.top;
const br = shown(".photo-list .bar"), nr = shown(".photo-list .note");
r.barTaller = !!br && br.height > space;
r.barInView = !!br && (r.barTaller ? !!nr && nr.top >= 0 && nr.bottom <= space : br.top >= 0 && br.bottom <= space);
await shot(false);
$("play").click();
$("big").click();
await sleep(300);
r.offAgain = !d.body.classList.contains("big") && d.querySelector("header").offsetHeight > 0;
$("big").click();
$("back").click();
await sleep(500);
r.offOnLeaving = !d.body.classList.contains("big") && $("big").getAttribute("aria-pressed") === "false";
window.result = { ...r, ok: r.pressed === "true" && r.side === innerWidth > innerHeight && r.headerHidden && r.titleHidden && r.fillsWidth && r.barInView && r.offAgain && r.offOnLeaving };
