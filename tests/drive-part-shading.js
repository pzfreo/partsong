// With nothing marked on the music, the part chosen from the list (Part 1,
// soprano?) is shaded on the pages as a marked one is (app.js renderMarks), on
// each system that has it, and the shading moves when another part is chosen.
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const marks = () => [...document.querySelectorAll("#follow rect.mark")].map((m) => Math.round(Number(m.getAttribute("y"))));
const r = {};
try {
  await waitFor(() => $("header-version").textContent, 20000, "the app starting");
  document.querySelector("#library-empty .hear-sample").click();
  await waitFor(() => !$("practice").hidden && marks().length, 30000, "the sample's pages, shaded");
  if ($("play").classList.contains("playing")) $("play").click();
  r.soprano = marks();
  await shot(false);
  document.querySelectorAll('#lines input[type="radio"]')[1].click(); // Part 2, alto?
  await sleep(500);
  r.alto = marks();
  r.ok = r.soprano.length >= 3 && r.alto.length === r.soprano.length && r.alto.every((y, i) => y > r.soprano[i]);
} catch (e) {
  r.error = String(e.stack || e);
}
window.result = r;
