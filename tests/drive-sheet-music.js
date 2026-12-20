// The sheet over the music (a tab opened: Part, tempo, Mix, Bars, Share) never
// covers all of it: some music shows above it (or beside it, sideways), and a
// tap on that music puts the sheet away. Run upright and sideways:
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs http://localhost:8765/index.html out.json 180 tests/drive-sheet-music.js sheet
//   LANDSCAPE=1 CHROME_FLAGS=--mute-audio ... (sideways: the landscape view, the controls down the side)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const r = {};
try {
  await waitFor(() => $("header-version").textContent, 20000, "the app starting");
  document.querySelector("#library-empty .hear-sample").click();
  await waitFor(() => !$("practice").hidden && $("play").classList.contains("playing"), 30000, "the sample playing");
  await sleep(700);
  // (the sample opens with the Part tab open, over part of the music: a tap on the music puts it away)
  r.openedOnPart = !$("panel").hidden && $("panel").dataset.pane === "part";
  if (r.openedOnPart) { await touchTap(innerWidth / 2, document.querySelector("header").offsetHeight + 60); await sleep(700); }
  r.firstTapCloses = $("panel").hidden;
  const sideways = innerWidth > innerHeight && matchMedia("(pointer: coarse)").matches; // (a phone held sideways)
  if (sideways && !document.body.classList.contains("big")) { $("big").click(); await sleep(800); }
  r.sideways = sideways;
  for (const tab of ["part", "tempo", "share"]) {
    document.querySelector(`.chip[data-open="${tab}"]`).click();
    await sleep(700);
    const sheet = $("panel").getBoundingClientRect();
    const head = document.querySelector("header").offsetHeight * !document.body.classList.contains("big");
    // The music left showing: above the sheet, or to its left sideways.
    const beside = sheet.left > innerWidth / 3;
    const shown = beside ? sheet.left : sheet.top - head;
    const at = beside ? [sheet.left / 2, innerHeight / 2] : [innerWidth / 2, head + (sheet.top - head) / 2];
    if (tab === "part") await shot(false);
    await touchTap(...at);
    await sleep(700);
    r[tab] = { shown: Math.round(shown), closedByTap: $("panel").hidden };
  }
  $("play").click();
  r.ok = r.openedOnPart && r.firstTapCloses && ["part", "tempo", "share"].every((t) => r[t].shown >= 150 && r[t].closedByTap);
} catch (e) {
  r.error = String(e.stack || e);
}
window.result = r;
