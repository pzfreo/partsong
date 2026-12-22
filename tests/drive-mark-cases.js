// Marks on made-up scores of a few lines (mk), each a case the review of the
// first mark (22 Dec) found: a unison line among divided ones, staves that
// change singers within a page or on a braced staff, each line tapped in turn,
// and Fix systems on one page of a score an older reader read.
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label); };
const db = await import("/db.js");
const { parsePage, buildScore } = await import("/score.js");
const svgs = () => [...document.querySelectorAll("#photo-list .page svg")];
const S = await import("/share.js");
await sleep(500);
const imgs = (await S.readScoreFile(new File([await (await fetch("/scores/if-ye-love-me.partsong.pdf")).blob()], "a.pdf"))).images;
const goTo = async (id) => {
  if ($("home").hidden) { $("back").click(); await waitFor(() => !$("home").hidden, 5000, "home"); }
  await sleep(500);
  await waitFor(() => document.querySelector(`#library li[data-id="${id}"] button`), 5000, id).then((b) => b.click());
  await waitFor(() => !$("practice").hidden, 10000, id); await sleep(500);
};
const openWith = async (id, pages, more = {}) => {
  await db.put({ id, title: id, created: 2, pages, images: pages.map((_, i) => imgs[i % 2]), played: true, ...more });
  await goTo(id);
  await waitFor(() => svgs().length === pages.length && svgs().every((s) => s.getAttribute("viewBox")), 30000, "photos");
  $("start-markup").click(); await sleep(400);
  return buildScore(pages.map((x) => parsePage(x)));
};
const tap = async (id, sys, staff) => {
  const svg = svgs()[sys.page], [, , w, h] = svg.getAttribute("viewBox").split(" ").map(Number), b = svg.getBoundingClientRect();
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: b.left + ((sys.box.x0 + sys.box.x1) / 2 / w) * b.width, clientY: b.top + ((staff.y0 + staff.y1) / 2 / h) * b.height }));
  await sleep(200);
  return { ...(await db.get(id)).manual };
};
// systems: [{ clefs: ["G","G8","F"], divided: [staffIdx] }] ; braced: all staves in one part
const mk = (systems, { braced = false } = {}) => {
  const n = systems[0].clefs.length;
  const clef = (c, num) => `<clef${num ? ` number="${num}"` : ""}><sign>${c[0]}</sign><line>${c[0] === "F" ? 4 : 2}</line>${c.endsWith("8") ? "<clef-octave-change>-1</clef-octave-change>" : ""}</clef>`;
  const bar = (b, staves, brace) => { const L = Math.floor(b / 3), first = b % 3 === 0, y0 = 200 + L * 700;
    let s = `<measure number="${b + 1}">${first && b ? '<print new-system="yes"/>' : ""}`;
    if (first) s += `<attributes>${b ? "" : "<divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>"}${brace && !b ? "<staves>2</staves>" : ""}${staves.map((k) => clef(systems[L].clefs[k], brace ? k + 1 : 0)).join("")}</attributes>`;
    staves.forEach((k, j) => { const x = 200 + (b % 3) * 600, y = y0 + k * 150; const c = systems[L].clefs[k];
      const note = (st, o, v) => `<note default-x="${x}" default-y="${-y}"><!--imgpos: ${x}, ${y}--><pitch><step>${st}</step><octave>${o}</octave></pitch><duration>4</duration><voice>${v}</voice><type>whole</type>${brace ? `<staff>${k + 1}</staff>` : ""}</note>`;
      if (j) s += "<backup><duration>4</duration></backup>";
      s += note("GECB"[(b + k) % 4], c[0] === "F" ? 2 : 4, 1);
      if ((systems[L].divided ?? []).includes(k)) s += "<backup><duration>4</duration></backup>" + note("CBAG"[(b + k) % 4], c[0] === "F" ? 2 : 3, 2);
    });
    return s + "</measure>"; };
  const all = [...Array(n).keys()], groups = braced ? [all] : all.map((k) => [k]);
  const parts = groups.map((g, i) => `<part id="P${i + 1}">${[...Array(systems.length * 3).keys()].map((b) => bar(b, g, braced)).join("")}</part>`);
  return `<?xml version="1.0"?><score-partwise version="4.0"><part-list>${parts.map((_, i) => `<score-part id="P${i + 1}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${parts.join("")}</score-partwise>`;
};
const marksOn = () => [...document.querySelectorAll("#photo-list text.mark-label")].map((t) => t.textContent);
const r = {};
const count = () => $("markup-count").textContent;
const done = async () => { $("markup-done").click(); await sleep(400); };
// (An app that has opened a score: the player is ready.)
{ const f = new File([await (await fetch("/scores/if-ye-love-me.partsong.pdf")).blob()], "a.partsong.pdf", { type: "application/pdf" });
  const dt = new DataTransfer(); dt.items.add(f); $("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor(() => !$("practice").hidden, 30000, "opened"); await sleep(500); }
const LINE = { clefs: ["G", "F"] }, TWO = { clefs: ["G", "F"], divided: [0, 1] };
let sc;
const taps = async (id, list) => { const out = []; for (const [i, k] of list) out.push([Object.keys(await tap(id, sc.systems[i], sc.systems[i].staves[k])).length, marksOn().join(), count()]); await done(); return out; };
// The first line in unison, the rest divided: upper, lower, unmarked, in all.
sc = await openWith("unison", [mk([LINE, TWO, TWO])]);
r.unison = await taps("unison", [[0, 0], [0, 0], [0, 0]]);
// Staves for men, then for women, on one page; and on a braced pair's lower staff.
sc = await openWith("within", [mk([{ clefs: ["G8", "G8", "F"] }, { clefs: ["G", "G", "G"] }])]);
r.within = await taps("within", [[0, 2]]);
sc = await openWith("braced", [mk([TWO], { braced: true }), mk([{ clefs: ["G", "G"], divided: [0, 1] }], { braced: true })]);
r.braced = await taps("braced", [[0, 1]]);
// Each line tapped in turn, as the video shows, twice for the lower voice.
const three = [mk([{ clefs: ["G", "G", "F"] }, { clefs: ["G", "G", "F"] }, { clefs: ["G", "G", "F"] }])];
sc = await openWith("turn", three);
r.turn = await taps("turn", [[0, 1], [1, 1], [2, 1], [2, 1]]);
sc = await openWith("turn2", [mk([TWO, TWO, TWO])]);
r.turn2 = await taps("turn2", [[0, 0], [0, 0], [1, 0], [1, 0], [2, 0], [2, 0]]);
// Only page 1's systems fixed: page 2 is still the old reader's, so the offer stays.
const drop = (x) => { const d = new DOMParser().parseFromString(x, "application/xml"); [...d.querySelectorAll("part")[1].querySelectorAll("measure")].at(-1).remove(); return new XMLSerializer().serializeToString(d); };
const bad = drop(three[0]);
await db.put({ id: "fix", title: "fix", created: 2, pages: [bad, bad], images: imgs, played: true, readBy: { version: "v513", device: "Android", browser: "", at: 1 } });
await goTo("fix");
await waitFor(() => svgs().length === 2 && svgs().every((s) => s.getAttribute("viewBox")), 30000, "photos");
r.offer = $("doubt-note").textContent;
$("start-fix").click(); await sleep(400);
{ const svg = svgs()[0], b = svg.getBoundingClientRect(), [, , , h] = svg.getAttribute("viewBox").split(" ").map(Number);
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + (275 / h) * b.height })); }
await sleep(200); $("fix-done").click(); await sleep(500);
await waitFor(() => !$("practice").hidden, 200000, "read"); await sleep(500);
const e = await db.get("fix");
r.fixed = { page1: e.pages[0] !== bad, page2: e.pages[1] === bad, readBy: e.readBy.version, note: $("doubt-note").textContent };
const is = (got, want) => JSON.stringify(got.map(([n, l]) => [n, l])) === JSON.stringify(want);
r.checks = {
  unison: is(r.unison, [[3, "upper voice,upper voice"], [3, "lower voice,lower voice"], [0, ""]]) && r.unison[1][2] === "All 3 lines marked. Where two voices share your staff: the lower.",
  within: is(r.within, [[1, ""]]), braced: r.braced[0][0] === 1,
  turn: r.turn.map(([n]) => n).join() === "3,3,3,2",
  turn2: is(r.turn2, [[3, "upper voice,upper voice,upper voice"], [3, "lower voice,lower voice,lower voice"], [3, "lower voice,upper voice,lower voice"], [3, "lower voice,lower voice,lower voice"], [3, "lower voice,lower voice,upper voice"], [3, "lower voice,lower voice,lower voice"]]),
  fixed: r.fixed.page1 && r.fixed.page2 && r.fixed.readBy === "v513" && /^Partsong reads music better.*Page.* 2 may/.test(r.fixed.note),
};
r.ok = Object.values(r.checks).every(Boolean);
window.result = r;
