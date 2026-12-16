// The website reads staves ahead: the encoder on the GPU takes the next staff
// while the decoder writes out this one (readAhead in omr-worker.js). The same
// MusicXML as one staff at a time, with onnxruntime's encoder and the exact one,
// and the next staff really is ready sooner. Needs a browser with a GPU.
// Run against http://localhost:8765/index.html.
const PAGES = ["mozart-missed-brace.jpg", "huron_0.png", "duet-then-choir.png", "mozart-askew.jpg"];
const reader = async (init) => {
  const w = new Worker("/omr-worker.js", { type: "module" });
  let id = 0; const waiting = new Map(); const logs = [];
  const ready = new Promise((res) => { w.onmessage = ({ data }) => {
    if (data.type === "ready") res();
    if (data.type === "log") logs.push(data.msg);
    if ((data.type === "result" || data.type === "error") && waiting.has(data.id)) { waiting.get(data.id)(data); waiting.delete(data.id); }
  }; });
  w.postMessage({ type: "init", ...init });
  await ready;
  const read = async (f) => { const image = await (await fetch("/testdata/" + f)).arrayBuffer(); return new Promise((res) => { const i = ++id; waiting.set(i, res); w.postMessage({ type: "recognise", id: i, image, systems: "" }, [image]); }); };
  return { read, logs, end: () => w.terminate() };
};
const out = {}; let ok = true;
for (const exact of [false, true]) {
  const got = {};
  for (const oneByOne of [true, false]) {
    const r = await reader({ exact, oneByOne });
    await r.read(PAGES[0]); // (the models load with the first)
    for (const f of PAGES) {
      const a = await r.read(f);
      const time = r.logs.filter((l) => l.startsWith("Page in")).pop();
      const staves = r.logs.filter((l) => l.startsWith("Running TrOmr")).length;
      (got[f] ??= []).push({ xml: a.xml, error: a.msg, time, staves });
    }
    r.end();
  }
  for (const f of PAGES) {
    const [one, ahead] = got[f];
    const same = !!one.xml && one.xml === ahead.xml && one.staves === ahead.staves;
    const did = /[1-9]\d* staves read ahead/.test(ahead.time) && !/read ahead/.test(one.time);
    ok &&= same && did;
    out[`${exact ? "exact" : "usual"} ${f}`] = { same, did, error: one.error ?? ahead.error, one: one.time, ahead: ahead.time };
  }
}
window.result = { out, ok };
