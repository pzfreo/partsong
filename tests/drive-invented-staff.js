// A staff the reader made up of chord names or words, squeezed in against a
// real one with hardly a note on it, isn't played: on page 1 it's alone on a
// line of music (a singer's report, 23 Dec: heard as a delay, an extra bar),
// on page 2 it's a part of its own. A score saved before (layout 5) keeps your
// part, the parts switched off, the marks and the repeats on the same music.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-invented-staff.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const { parsePage, buildScore } = await import("/score.js");
// A bar of a tune on a staff at y (80 tall), a note a beat from x; none: a rest with no place.
const none = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice><staff>1</staff></note>';
const bar = (steps, octave, y, x, staff = 1, x0 = 100) => [...steps].map((step, i) => `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${4 / steps.length}</duration><voice>${staff}</voice><staff>${staff}</staff><!-- imgpos: ${x + 100 * i}, ${y + 40} --><!-- staff-box: ${x0}, ${y}, 2000, ${y + 80} --></note>`).join("");
const page = (parts) => `<?xml version="1.0"?><score-partwise><part-list>${parts.map((_, i) => `<score-part id="P${i}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${parts
  .map(({ staves, lines }, p) => {
    let n = 0;
    return `<part id="P${p}">${lines.flatMap((bars) => bars.map((notes, j) => `<measure number="${++n}">${n === 1 ? `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>${staves}</staves><clef number="1"><sign>G</sign><line>2</line></clef></attributes>` : ""}${j === 0 ? '<print new-system="yes"/>' : ""}${notes}</measure>`)).join("")}</part>`;
  })
  .join("")}</score-partwise>`;
const back = "<backup><duration>4</duration></backup>";
// Tunes, a bar at a time. The piano's right hand has the voice's a bar later:
// going by time, a bar gone would make it the voice.
const tune = ["CDEF", "GEAC", "DGBE", "ACFD", "EBGA", "FADG", "BCEG", "GFCA", "DEAB", "CGDF"];
const later = ["GGAA", ...tune];
const low = ["CCGG", "FFCC", "GGDD", "AAEE", "DDAA", "EEBB", "CCFF", "GGCC", "AADD", "FFGG"];
const at = [300, 1200];
const line = (t, k, octave, y) => at.map((x, i) => bar(t[k + i], octave, y, x));
const piano = (k, y) => at.map((x, i) => bar(later[k + i], 4, y, x, 1) + back + bar(low[k + i], 3, y + 200, x, 2));
const pages = (gap, made) => [
  // A staff made up over the first of three lines of music, the voice at y 400, 1200, 2000.
  page([
    { staves: 1, lines: [[bar(made, 4, 400 - gap, 1400, 1, 1100)], line(tune, 0, 4, 400), line(tune, 2, 4, 1200), line(tune, 4, 4, 2000)] },
    { staves: 2, lines: [[none], piano(0, 650), piano(2, 1450), piano(4, 2250)] },
  ]),
  page([
    { staves: 1, lines: [line(tune, 6, 4, 400), line(tune, 8, 4, 1200)] },
    { staves: 1, lines: [[none, none], [bar("A", 4, 1310, 300), bar("A", 4, 1310, 1200)]] },
    { staves: 2, lines: [piano(6, 650), piano(8, 1430)] },
  ]),
];
const made = pages(110, "A");
const build = (xs, o) => buildScore(xs.map((x) => parsePage(x, o)));
const shape = (s) => [s.measures.length, s.systems.map((x) => x.bars.length).join(""), s.lines.map((l) => `${l.staffKey}:${l.notes.length}`).join(" "), s.length].join(" | ");
const was = build(made, { invented: true });
const now = build(made);
const r = { was: shape(was), now: shape(now), sheetBars: now.measures.map((m) => m.sheetBar).join("") };
// Not taken for made up: a staff as far from the next as others are, or one with music on it.
r.apart = shape(build(pages(200, "A").slice(0, 1)));
r.sung = shape(build(pages(110, "ACEG").slice(0, 1)));

// Four voices and a piano, and a made-up staff that's a part of its own: with
// it gone the third voice is the tenor, played an octave lower than written.
const tunes = [tune, low, [...tune].reverse(), [...low].reverse()];
const choir = [page([
  ...tunes.map((t, v) => ({ staves: 1, lines: [line(t, 0, 4, 400 + 250 * v), line(t, 2, 4, 2400 + 250 * v)] })),
  { staves: 1, lines: [[none, none], [bar("A", 4, 3260, 300), none]] },
  { staves: 2, lines: [piano(0, 1400), piano(2, 3400)] },
])];
const choirWas = build(choir, { invented: true }), choirNow = build(choir);
const names = (s) => s.lines.map((l) => `${l.label} ${l.staffKey} ${l.notes[0].midi}`).join(", ");
Object.assign(r, { choirWas: names(choirWas), choirNow: names(choirNow) });

// Saved before: your part the voice, the piano's left hand and the made-up part
// off, the third printed line and page 2's second marked, a repeat from bar 7
// (printed 6) back to 6 (5).
const id = (s, key) => s.lines.findIndex((l) => l.staffKey === key);
const voice = id(was, "1#0/1"), third = id(choirWas, "1#2/1");
const entry = (layout) => ({ id: `invented${layout}`, title: `Made-up staff ${layout}`, created: Date.now(), pages: made, layout, mine: voice, excluded: [id(was, "1#1/1"), id(was, "2#0/2")], manual: { 3: voice, 5: voice }, markedStaff: { 3: "1#0/1", 5: "1#0/1" }, repeats: { 7: 6 } });
const choirEntry = (layout) => ({ id: `choir${layout}`, title: `Choir ${layout}`, created: Date.now(), pages: choir, layout, mine: third, manual: { 0: third, 1: third }, markedStaff: { 0: "1#2/1", 1: "1#2/1" } });
const db = (mode, fn) => new Promise((res, rej) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", mode); const out = fn(tx.objectStore("scores")); tx.oncomplete = () => res(out.result); tx.onerror = rej; }; });
const mine = was.lines.findIndex((l) => l.staffKey === "1#0/1");
await db("readwrite", (s) => { for (const e of [entry(4), entry(5), choirEntry(3), choirEntry(4), choirEntry(5)]) s.put(e); return {}; });
const d = document;
const moved = async (e, score) => {
  d.getElementById("back").click();
  const button = () => [...d.querySelectorAll("#library button")].find((b) => b.textContent.includes(e.title) && b.offsetParent);
  (await waitFor(button, 20000, "library")).click();
  const saved = await waitFor(async () => { const x = await db("readonly", (s) => s.get(e.id)); return x.layout === 6 && x; }, 10000, "the score moved on");
  await sleep(500);
  const key = (i) => score.lines[i]?.staffKey;
  return [key(saved.mine), (saved.excluded ?? []).map(key).join(" "), Object.entries(saved.manual).map(([k, i]) => `${k}:${key(i)}`).join(" "), JSON.stringify(saved.markedStaff), JSON.stringify(saved.repeats)].join(" | ");
};
for (const n of [5, 4]) r[`from${n}`] = await moved(entry(n), now);
// The bars as the As read view numbers them: the counter's, the made-up bar as the one before it (here the first).
d.getElementById("view-toggle").click();
r.numbered = await waitFor(() => { const s = d.querySelectorAll("#osmd svg"); return s.length === 2 && [...s].map((x) => [...x.querySelectorAll("text")].map((t) => t.textContent).filter((t) => /^\d+$/.test(t)).join(" ")).join(" / "); }, 20000, "As read");
for (const n of [5, 4, 3]) r[`choir${n}`] = await moved(choirEntry(n), choirNow);
const right = '1#0/1 | 2#0/2 | 2:1#0/1 4:1#0/1 | {"2":"1#0/1","4":"1#0/1"} | {"6":5}';
const rightChoir = '1#2/1 |  | 0:1#2/1 1:1#2/1 | {"0":"1#2/1","1":"1#2/1"} | ';
r.ok = r.was === "11 | 122222 | 1#0/1:41 1#1/1:2 2#0/1:40 2#0/2:40 | 44" && r.now === "10 | 22222 | 1#0/1:40 2#0/1:40 2#0/2:40 | 40" && r.sheetBars === "1234560123"
  && r.apart.startsWith("7 |") && r.sung.startsWith("7 |") && r.from5 === right && r.from4 === right && r.numbered === "2 4 6 / 7 9" && [r.choir5, r.choir4, r.choir3].every((x) => x === rightChoir);
window.result = r;
