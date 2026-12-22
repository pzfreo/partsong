// A score read again: marks, your part and repeats move to what's in the same
// place on the page (app.js moveChoices, run here on its own), whatever the new
// reading numbers them. God so loved the world against itself, with its parts
// written in another order, a page taken out, a new photo of a page, and a page
// put in. (Lines renumbered: drive-mark-cases and the test scores.) Run against http://localhost:8765/index.html.
const { parsePage, buildScore } = await import("/score.js");
const { readScoreFile } = await import("/share.js");
const src = await (await fetch("/app.js")).text();
const at = src.indexOf("function moveChoices("), v = src.indexOf("const VOICE_ORDER");
const code = src.slice(v, src.indexOf("\n", src.indexOf("const voicesOn")) + 1) + src.slice(at, src.indexOf("\n}\n", at) + 3);
const move = new Function("buildScore", "parsePage", "score", `${code}; return moveChoices;`)(buildScore, parsePage, null);
const pages = (await readScoreFile(new File([await (await fetch("/scores/god-so-loved-the-world.partsong.pdf")).blob()], "a.pdf"))).pages;
const build = (xs) => buildScore(xs.map((x) => parsePage(x)));
const old = build(pages);
const J = 1; // the altos' staff
const y = (score, p, man) => score.systems.filter((s) => s.page === p).map((s) => { const st = s.staves.find((t) => t.lines.includes(man[s.index])); return st ? Math.round(st.y0) : null; }).join();
const entry = (xs) => ({ pages: xs, mine: old.systems[0].staves[J].lines[0], repeats: { 20: 3 }, manual: Object.fromEntries(old.systems.map((s) => [s.index, s.staves[J].lines[0]])), markedStaff: Object.fromEntries(old.systems.map((s) => [s.index, s.staves[J].key])) });
const same = pages.map((_, i) => ({ was: i, blob: 1, first: 1 }));
const r = { checks: {} };
const was = pages.map((_, p) => y(old, p, entry(pages).manual));
// Read the same: nothing moves.
let e = entry(pages), left = move(e, pages, same).unmarked;
r.checks.same = left === 0 && JSON.stringify(e) === JSON.stringify(entry(pages));
// The parts written bottom to top: other line numbers, the same staves.
const upside = pages.map((x) => { const d = new DOMParser().parseFromString(x, "application/xml"), root = d.documentElement; for (const p of [...root.querySelectorAll(":scope > part")].reverse()) root.append(p); return new XMLSerializer().serializeToString(d); });
e = entry(upside); left = move(e, pages, same).unmarked;
const up = build(upside);
r.upside = [e.mine, entry(pages).mine, Object.values(e.manual).join()];
r.checks.upside = left === 0 && pages.every((_, p) => y(up, p, e.manual) === was[p]) && up.systems[0].staves[J].lines.includes(e.mine);
// The first page taken out: bars, systems and pages count from the second.
e = entry(pages.slice(1)); left = move(e, pages, same.slice(1)).unmarked;
const cut = build(pages.slice(1)), gone = old.measures.filter((m) => m.sheet === 0).length;
r.cut = [e.repeats, gone];
r.checks.cut = left === 0 && pages.slice(1).every((_, p) => y(cut, p, e.manual) === was[p + 1]);
r.checks.cutRepeat = Object.keys(e.repeats).length === 0; // (it went back to a bar on that page)
// A new photo of page 2, everything elsewhere on it.
const shifted = pages.map((x, i) => (i !== 1 ? x : x.replace(/imgpos: ([\d.-]+), ([\d.-]+)/g, (_, a, b) => `imgpos: ${+a + 900}, ${+b + 900}`).replace(/default-y="(-?[\d.]+)"/g, (_, b) => `default-y="${+b - 900}"`)));
e = entry(shifted); left = move(e, pages, same.map((p, i) => (i === 1 ? { ...p, retaken: true } : p))).unmarked;
r.checks.retaken = left === 0 && JSON.stringify(e.manual) === JSON.stringify(entry(pages).manual) && e.repeats[20] === 3;
// Page 2 cut in two by the reader: nothing to go by, so its lines are counted as unmarked.
e = entry(pages); left = move(e, pages, same.map((p, i) => (i === 1 ? { blob: 1 } : p))).unmarked;
r.checks.unmarked = left === old.systems.filter((s) => s.page === 1).length;
// A page with a bar fewer in a new photo: its repeat can't be placed, and is counted. One past the end isn't an error.
const fewer = pages.map((x, i) => (i !== 0 ? x : x.replace(/<measure number="5"[\s\S]*?<\/measure>/g, "")));
r.checks.lostRepeat = move(entry(fewer), pages, same.map((p, i) => (i === 0 ? { ...p, retaken: true } : p))).repeats === 1;
r.checks.pastEnd = move({ ...entry(pages), repeats: { 9999: 1 } }, pages, same.map((p, i) => (i === 1 ? { blob: 1 } : p))).repeats === 1;
r.ok = Object.values(r.checks).every(Boolean);
window.result = r;
