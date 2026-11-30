// A part read with fewer bars than the others in one system is filled with
// empty bars, so its later systems stay in step. Apple tree (testdata/
// apple-tree-split, 30 Nov): show-through from the back of a hymnbook page was
// grouped with the third unison line, so the lower SSAA part read 1-2 bars
// there for the line's 5, and from then on played a system early: the unison
// line with the first SSAA line's lower stave ("playing two systems at once").
// The ghost's whole-note bar also held up bar 10, a one-beat pickup, for 4
// beats: the short part's bars there are rests now, timed as the others.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-short-part.js
const { buildScore, parsePage, playOrder } = await import("/score.js");
const pages = await Promise.all([0, 1].map((i) => fetch(`/testdata/apple-tree-split/apple_${i}.musicxml`).then((r) => r.text())));
const s = buildScore(pages.map((x) => parsePage(x)));
const sys = s.systems.filter((x) => x.page === 0).map((x) => ({ bars: `${x.bars[0].number}-${x.bars.at(-1).number}`, staves: x.staves.map((st) => Math.round(st.y0)) }));
const has = (k, ...ys) => ys.every((y) => sys[k].staves.some((s0) => Math.abs(s0 - y) < 30));
const r = { bars: s.measures.length, sys };
// The first SSAA line (bars 15-19): its own two staves; the third unison line
// (10-14) doesn't reach down into it.
r.ssaa1Together = sys[3]?.bars === "15-19" && has(3, 1971, 2232);
r.unisonAlone = sys[2]?.bars === "10-14" && sys[2].staves.every((y) => y < 1700);
r.bar10 = s.measures[9].length;
// Made-up pages: per part, bars of one crotchet (n: 0 an empty bar), with
// system starts (sys) and end repeats (back).
const xml = (parts) =>
  `<?xml version="1.0"?><score-partwise><part-list>${parts.map((_, i) => `<score-part id="P${i}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${parts
    .map((bars, i) => `<part id="P${i}">${bars.map((b, j) => `<measure number="${j + 1}">${j === 0 ? "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>" : ""}${b.sys ? '<print new-system="yes"/>' : ""}${b.n ?? 1 ? "<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>" : ""}${b.back ? '<barline location="right"><repeat direction="backward"/></barline>' : ""}</measure>`).join("")}</part>`)
    .join("")}</score-partwise>`;
const build = (parts) => {
  const t = buildScore([parsePage(xml(parts))]);
  return {
    systems: t.systems.map((x) => `${x.bars[0].number}-${x.bars.at(-1).number}`).join(" "),
    back: t.measures.filter((m) => m.repeatBackward).map((m) => m.number).join(","),
    order: playOrder(t.measures, 0, t.measures.length - 1).map((i) => i + 1).join(","),
    notes: t.lines.map((l) => l.notes.length).join(","),
  };
};
// A part a bar short in system 1: its later systems stay in step (they used to
// break a bar early, making extra systems).
r.oneShort = build([
  [{ sys: 1 }, {}, {}, { sys: 1 }, {}, {}, { sys: 1 }, {}],
  [{ sys: 1 }, {}, { sys: 1 }, {}, {}, { sys: 1 }, {}],
]);
// Two parts tie (2 bars and 1): the extra bar is an empty one, so the part
// with 1 is right, and keeps its note (it was made rests by part order).
r.tie = build([
  [{ sys: 1 }, {}, {}, { sys: 1 }, { n: 0 }],
  [{ sys: 1 }, {}, {}, { sys: 1 }],
]);
// The short part's end repeat goes to the end of the system, not its last bar.
r.repeat = build([
  [{ sys: 1 }, {}, {}, { sys: 1 }, {}],
  [{ sys: 1 }, {}, {}, { sys: 1 }, {}],
  [{ sys: 1 }, { back: 1 }, { sys: 1 }, {}],
]);
const okCases = r.oneShort.systems === "1-3 4-6 7-8" && r.tie.notes === "4,4" && r.repeat.back === "3" && r.repeat.order === "1,2,3,1,2,3,4,5";
window.result = { ...r, okCases, ok: r.bars === 43 && r.ssaa1Together && r.unisonAlone && r.bar10 === 1 && okCases };
