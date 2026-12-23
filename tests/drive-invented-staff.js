// A staff the reader made up of chord names or words, squeezed in against a
// real one with hardly a note on it, isn't played: on page 1 it's alone on a
// line of music (a singer's report, 23 Dec: heard as a delay, an extra bar),
// on page 2 it's a part of its own. A score saved before (layout 5) keeps your
// part, the parts switched off, the marks and the repeats on the same music.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-invented-staff.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const { parsePage, buildScore } = await import("/score.js");
// A staff at y (80 tall), n notes in a bar from x; none: a rest with no place.
const notes = (step, y, x, n, staff = 1, x0 = 100) => Array.from({ length: n }, (_, i) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${4 / n}</duration><voice>${staff}</voice><staff>${staff}</staff><!-- imgpos: ${x + 100 * i}, ${y + 40} --><!-- staff-box: ${x0}, ${y}, 2000, ${y + 80} --></note>`).join("");
const none = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><staff>1</staff></note>';
const page = (parts) => `<?xml version="1.0"?><score-partwise><part-list>${parts.map((_, i) => `<score-part id="P${i}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${parts
  .map(({ staves, lines }, p) => {
    let n = 0;
    return `<part id="P${p}">${lines.flatMap((bars) => bars.map((bar, j) => `<measure number="${++n}">${n === 1 ? `<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>${staves}</staves></attributes>`.replace("<divisions>4", "<divisions>1") : ""}${j === 0 ? '<print new-system="yes"/>' : ""}${bar}</measure>`)).join("")}</part>`;
  })
  .join("")}</score-partwise>`;
const back = "<backup><duration>4</duration></backup>";
const voice = (y, step = "C") => [300, 1200].map((x) => notes(step, y, x, 4));
const piano = (y) => [300, 1200].map((x) => notes("E", y, x, 4, 1) + back + notes("G", y + 200, x, 4, 2));
const pages = (gap, n) => [
  // Three lines of music, the voice at y 400, 1200, 2000, and a staff made up over the second.
  page([
    { staves: 1, lines: [voice(400), [notes("A", 1200 - gap, 1400, n, 1, 1100)], voice(1200), voice(2000)] },
    { staves: 2, lines: [piano(650), [none], piano(1450), piano(2250)] },
  ]),
  page([
    { staves: 1, lines: [voice(400), voice(1200)] },
    { staves: 1, lines: [[none, none], [notes("A", 1310, 300, 1), notes("A", 1310, 1200, 1)]] },
    { staves: 2, lines: [piano(650), piano(1430)] },
  ]),
];
const made = pages(110, 1);
const build = (xs, o) => buildScore(xs.map((x) => parsePage(x, o)));
const shape = (s) => [s.measures.length, s.systems.map((x) => x.bars.length).join(""), s.lines.map((l) => `${l.staffKey}:${l.notes.length}`).join(" "), s.length].join(" | ");
const was = build(made, { invented: true });
const now = build(made);
const r = { was: shape(was), now: shape(now), sheetBars: now.measures.map((m) => m.sheetBar).join("") };
// Not taken for made up: a staff as far from the next as others are, or one with music on it.
r.apart = shape(build(pages(200, 1).slice(0, 1)));
r.sung = shape(build(pages(110, 4).slice(0, 1)));

// Saved before: your part the voice, the piano and the made-up part off, the third printed line and
// page 2's second marked, a repeat from bar 7 (printed 6) back to 6 (5).
const off = was.lines.filter((l) => l.staffKey !== "1#0/1").map((l) => l.id);
const db = (mode, fn) => new Promise((res, rej) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", mode); const out = fn(tx.objectStore("scores")); tx.oncomplete = () => res(out.result); tx.onerror = rej; }; });
const mine = was.lines.findIndex((l) => l.staffKey === "1#0/1");
const entry = (layout) => ({ id: `invented${layout}`, title: `Made-up staff ${layout}`, created: Date.now(), pages: made, layout, mine, excluded: off, manual: { 3: mine, 5: mine }, markedStaff: { 3: "1#0/1", 5: "1#0/1" }, repeats: { 7: 6 } });
await db("readwrite", (s) => (s.put(entry(4)), s.put(entry(5))));
const d = document;
const moved = async (layout) => {
  d.getElementById("back").click();
  const button = () => [...d.querySelectorAll("#library button")].find((b) => b.textContent.includes(`Made-up staff ${layout}`) && b.offsetParent);
  (await waitFor(button, 20000, "library")).click();
  const saved = await waitFor(async () => { const e = await db("readonly", (s) => s.get(`invented${layout}`)); return e.layout === 6 && e; }, 10000, "the score moved on");
  const key = (i) => now.lines[i]?.staffKey;
  return [key(saved.mine), saved.excluded.map(key).join(" "), JSON.stringify(Object.entries(saved.manual).map(([k, i]) => [k, key(i)])), JSON.stringify(saved.markedStaff), JSON.stringify(saved.repeats)].join(" | ");
};
r.from5 = await moved(5);
await sleep(500);
r.from4 = await moved(4);
const right = '1#0/1 | 2#0/1 2#0/2 | [["2","1#0/1"],["4","1#0/1"]] | {"2":"1#0/1","4":"1#0/1"} | {"6":5}';
r.ok = r.was === "11 | 212222 | 1#0/1:41 1#1/1:2 2#0/1:40 2#0/2:40 | 44" && r.now === "10 | 22222 | 1#0/1:40 2#0/1:40 2#0/2:40 | 40" && r.sheetBars === "0134560123"
  && r.apart.startsWith("7 |") && r.sung.startsWith("7 |") && r.from5 === right && r.from4 === right;
window.result = r;
