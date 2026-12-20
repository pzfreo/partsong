// "Read again" on a score re-reads its saved photos into the same score,
// keeping its title and settings; the old music stays saved until the new
// reading is done. Its systems are shown to check first, as on a first read
// (the reader may group them differently now), and systems fixed before
// are let go (hintsAfter {}). Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const db = await import("/db.js");
await sleep(500);
document.querySelector("#home .footer-sample .try-sample").click();
await waitFor(() => document.querySelectorAll("#pages img").length === 3 && !$("recognise").disabled, 30000, "sample pages");
$("recognise").click();
await waitFor(() => !$("practice").hidden, 900000, "read");
const r = { button: !$("read-again").hidden && !$("read-again").disabled };
$("title").value = "Renamed"; $("title").dispatchEvent(new Event("change"));
$("tempo").value = 120; $("tempo").dispatchEvent(new Event("change"));
await sleep(500);
// Systems fixed before (here a band at the top of page 1 that no staff is in)
// are let go: Read again reads afresh, and the score keeps none.
const [saved] = await db.all();
await db.update(saved.id, { systemHints: { 0: [[0, 5]] } });
location.hash = ""; $("new-scan").click(); history.back(); await sleep(600);
await waitFor(() => document.querySelectorAll("#library li").length === 1 && !$("home").hidden, 5000, "library");
document.querySelector("#library li button").click();
await waitFor(() => !$("practice").hidden, 10000, "opened again");
await sleep(500);
const [before] = await db.all();
r.hintsBefore = JSON.stringify(before.systemHints);
let checkShown = false;
const watch = setInterval(() => { if (!$("systems-check").hidden) checkShown = true; }, 100);
$("read-again").click();
await waitFor(() => !$("scan").hidden, 5000, "scan screen");
r.during = { name: $("scan-name").value, pages: document.querySelectorAll("#pages img").length };
const mid = await db.all();
r.midSaved = mid.length === 1 && mid[0].pages.every(Boolean) && !mid[0].pending;
await shot(false);
await waitFor(() => !$("practice").hidden, 900000, "read again");
clearInterval(watch);
r.checkShown = checkShown;
await sleep(500);
const after = await db.all();
r.hintsAfter = JSON.stringify(after[0].systemHints ?? {});
r.after = { count: after.length, sameId: after[0].id === before.id, title: after[0].title, tempo: after[0].tempo, pending: after[0].pending, pages: after[0].pages.filter(Boolean).length, shownTitle: $("title").value, shownTempo: $("tempo").value };
$("settings").click();
await sleep(500);
$("delete").scrollIntoView({ block: "center" });
await sleep(300);
await shot(false);
window.result = r;
