// A score with no part chosen opens with settings showing, but only until it
// has been played: once played, it opens on the music. A photo-less score
// (an opened MusicXML file) the same. Seeds testdata/huron_0..3.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 120 tests/drive-panel-played.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const idx = [0, 1, 2, 3];
const pages = await Promise.all(idx.map((i) => fetch(`/testdata/huron_${i}.musicxml`).then((r) => r.text())));
const images = await Promise.all(idx.map((i) => fetch(`/testdata/huron_${i}.png`).then((r) => r.blob())));
const put = (entry) => new Promise((res, rej) => {
  const q = indexedDB.open("partscanner", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" });
  q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); tx.objectStore("scores").put(entry); tx.oncomplete = res; tx.onerror = rej; };
});
await put({ id: "p-photos", title: "No part chosen", created: Date.now(), pages, images });
await put({ id: "p-xml", title: "No photos", created: Date.now() - 1000, pages, mine: 0 });
const d = document, $ = (id) => d.getElementById(id);
$("back").click(); await sleep(600); // re-render the library with the seeded scores
const open = async (title) => {
  if (!$("practice").hidden) { $("back").click(); await waitFor(() => $("practice").hidden, 5000, "home"); await sleep(600); } // (Back finishes going home first)
  await waitFor(() => [...d.querySelectorAll("#library button")].find((b) => b.textContent.includes(title)), 20000, title);
  [...d.querySelectorAll("#library button")].find((b) => b.textContent.includes(title)).click();
  await sleep(1200);
  return !$("panel").hidden;
};
const r = {};
for (const title of ["No part chosen", "No photos"]) {
  const first = await open(title);
  if (!$("panel").hidden) $("panel-close").click();
  await sleep(300);
  $("play").click(); await sleep(800); $("play").click();
  await sleep(300);
  const again = await open(title);
  r[title] = { first, again };
}
window.result = { ...r, ok: Object.values(r).every((x) => x.first && !x.again) };
