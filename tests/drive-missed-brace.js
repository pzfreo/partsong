// A piano's brace seen on some of a page's systems and missed on another: every
// system still gets four voices and one piano (homr 1.0's staff relation models;
// before v562, join_missed_pairs in omr-rs/src/layout.rs). A phone photo of Mozart's Ave verum, page 1: the piano
// stopped at bar 15 and a sixth part began (16 Dec 2026). The finding of the
// systems, then the page read: the piano has notes in all 23 bars.
// And a page where the same rule would be wrong (engraved for this): a duet with
// piano, then an unaccompanied choir of as many staves. The tenor and bass stay
// two parts: no barline runs between them (homr's models take them for a piano;
// split_unjoined_grand_staffs splits them).
// Run against http://localhost:8765/index.html.
// Two solos and their piano, then soprano, alto, tenor and bass (the wrong rule gave [1,1,2]).
const DUET = "4,4 parts [1,1,2,1,1]";
const w = new Worker("/omr-worker.js", { type: "module" });
let id = 0; const waiting = new Map();
const ready = new Promise((res) => { w.onmessage = ({ data }) => {
  if (data.type === "ready") res();
  if ((data.type === "result" || data.type === "error") && waiting.has(data.id)) { waiting.get(data.id)(data); waiting.delete(data.id); }
}; });
w.postMessage({ type: "init", exact: true });
await ready;
const ask = async (type, file = "mozart-missed-brace.jpg") => { const image = await (await fetch("/testdata/" + file)).arrayBuffer(); return new Promise((res) => { const i = ++id; waiting.set(i, res); w.postMessage({ type, id: i, image, systems: "" }, [image]); }); };
const l = await ask("layout");
const r = await ask("recognise");
const parts = [...new DOMParser().parseFromString(r.xml ?? "<x/>", "text/xml").querySelectorAll("part")].map((p) => `${p.querySelector("staves")?.textContent ?? 1} stave(s), notes in ${[...p.querySelectorAll("measure")].filter((m) => m.querySelector("pitch")).length} bars`);
const duet = await ask("layout", "duet-then-choir.png");
const duetSystems = (duet.systems ?? []).map((s) => s.length).join(",") + " parts " + JSON.stringify(duet.parts);
const systems = (l.systems ?? []).map((s) => s.length).join(",") + " parts " + JSON.stringify(l.parts);
window.result = { error: l.msg ?? r.msg ?? duet.msg, systems, parts, duetSystems, ok: duetSystems === DUET && systems === "6,6,6 parts [1,1,1,1,2]" && parts.length === 5 && parts[4] === "2 stave(s), notes in 23 bars" };
