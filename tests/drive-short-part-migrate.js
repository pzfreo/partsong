// Layout 5 fills a part short of bars in a system (score.js alignSegment),
// which can change where systems break: a score saved before keeps its part
// marks on the same lines of music. A made-up page of 3 lines (bars 1-3, 4-6,
// 7-8) where the lower part reads line 1 a bar short: before, systems broke
// at 1-2, 3, 4-5, 6, 7-8, so a mark on the old third system (bars 4-5) is on
// the second line, system 2 now.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-short-part-migrate.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
// Per part, per line: its bars. The upper part at y 100/400/700, the lower 100 below.
const lines = [[3, 3, 2], [2, 3, 2]];
const xml = `<?xml version="1.0"?><score-partwise><part-list>${lines.map((_, i) => `<score-part id="P${i}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${lines
  .map((counts, p) => {
    let n = 0;
    const bars = counts.flatMap((c, line) => Array.from({ length: c }, (_, j) => `<measure number="${++n}">${n === 1 ? "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>" : ""}${j === 0 ? '<print new-system="yes"/>' : ""}<note><pitch><step>${"CE"[p]}</step><octave>4</octave></pitch><duration>4</duration><!-- imgpos: ${150 + 300 * j}, ${100 + 300 * line + 100 * p} --></note></measure>`));
    return `<part id="P${p}">${bars.join("")}</part>`;
  })
  .join("")}</score-partwise>`;
await new Promise((res, rej) => {
  const q = indexedDB.open("partscanner", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" });
  q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); tx.objectStore("scores").put({ id: "short-migrate", title: "Short part", created: Date.now(), pages: [xml], layout: 4, manual: { 2: 1 }, mine: 0 }); tx.oncomplete = res; tx.onerror = rej; };
});
const d = document, $ = (id) => d.getElementById(id);
$("back").click();
await waitFor(() => [...d.querySelectorAll("#library button")].find((b) => b.textContent.includes("Short part")), 20000, "library");
[...d.querySelectorAll("#library button")].find((b) => b.textContent.includes("Short part")).click();
await sleep(1500);
const saved = await new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onsuccess = () => { const g = q.result.transaction("scores").objectStore("scores").get("short-migrate"); g.onsuccess = () => res(g.result); }; });
const r = { layout: saved.layout, manual: saved.manual, systems: $("panel")?.textContent.match(/(\d+) systems? in all/)?.[1] };
window.result = { ...r, ok: r.layout === 5 && JSON.stringify(Object.keys(r.manual)) === '["1"]' };
