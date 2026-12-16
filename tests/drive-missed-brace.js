// A piano's brace seen on some of a page's systems and missed on another: every
// system still gets four voices and one piano (join_missed_pairs in
// omr-rs/src/layout.rs). A phone photo of Mozart's Ave verum, page 1: the piano
// stopped at bar 15 and a sixth part began (16 Dec 2026). The finding of the
// systems, then the page read: the piano has notes in all 23 bars.
// Run against http://localhost:8765/index.html.
const w = new Worker("/omr-worker.js", { type: "module" });
let id = 0; const waiting = new Map();
const ready = new Promise((res) => { w.onmessage = ({ data }) => {
  if (data.type === "ready") res();
  if ((data.type === "result" || data.type === "error") && waiting.has(data.id)) { waiting.get(data.id)(data); waiting.delete(data.id); }
}; });
w.postMessage({ type: "init", exact: true });
await ready;
const ask = async (type) => { const image = await (await fetch("/testdata/mozart-missed-brace.jpg")).arrayBuffer(); return new Promise((res) => { const i = ++id; waiting.set(i, res); w.postMessage({ type, id: i, image, systems: "" }, [image]); }); };
const l = await ask("layout");
const r = await ask("recognise");
const parts = [...new DOMParser().parseFromString(r.xml ?? "<x/>", "text/xml").querySelectorAll("part")].map((p) => `${p.querySelector("staves")?.textContent ?? 1} stave(s), notes in ${[...p.querySelectorAll("measure")].filter((m) => m.querySelector("pitch")).length} bars`);
const systems = (l.systems ?? []).map((s) => s.length).join(",") + " parts " + JSON.stringify(l.parts);
window.result = { error: l.msg ?? r.msg, systems, parts, ok: systems === "6,6,6 parts [1,1,1,1,2]" && parts.length === 5 && parts[4] === "2 stave(s), notes in 23 bars" };
