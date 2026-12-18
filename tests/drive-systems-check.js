// Two phases: Read music first finds the systems on every page (no staff is
// read yet), showing each page to check as soon as it's found; tapping Read music there reads the
// staves with them. There was a tree, page 1, whose piano the reader leaves
// out of the choir's systems, fixed here reads once with those systems, and
// the parts panel afterwards doesn't ask you to check the systems again.
// The bar shows how many systems the red lines make, updated on each tap
// ("so far" until every page's systems are found, then "in all").
// Run against http://localhost:8765/index.html.
window.manualCheck = true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const db = await import("/db.js");
const sc = await import("/score.js");
await sleep(500);
let staffReads = 0;
let pagesRead = 0;
const log = console.log;
console.log = (...a) => {
  const t = a.join(" ");
  if (/Running TrOmr inference/.test(t)) staffReads++;
  if (/Page in \d+ ms/.test(t)) pagesRead++;
  log(...a);
};
const pdf = new File([await (await fetch("/testdata/tree.pdf")).blob()], "tree.pdf", { type: "application/pdf" });
const dt = new DataTransfer(); dt.items.add(pdf);
$("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change"));
// A PDF opens on its pages (step 1 of 3); reading starts with Read music.
await waitFor(() => /^Check the pages/.test($("status").textContent), 120000, "pages added");
$("recognise").click();
await waitFor(() => !$("systems-check").hidden, 900000, "systems check");
// It opens as soon as page 1's systems are found, the rest following, and
// Read music waits for the last.
const r = { systemsWhileFinding: $("check-systems").textContent, firstShown: document.querySelectorAll("#check-list .check-page").length, lockedWhileFinding: $("check-done").hidden && !$("check-stop").hidden && $("recognise").hidden, waitText: $("check-wait").textContent, keepWhileFinding: !$("check-keep").hidden };
await waitFor(() => !$("check-done").hidden, 900000, "all systems found");
r.stopGone = $("check-stop").hidden;
r.doneText = $("check-wait").textContent;
r.keepAfterFinding = !$("check-keep").hidden;
r.staffsReadBeforeCheck = staffReads;
r.intro = $("check-intro").textContent;
r.pagesShown = [...document.querySelectorAll("#check-list .check-page")].map((p) => p.textContent).join(" | ");
const svg = document.querySelector("#check-list svg");
await waitFor(() => svg.getAttribute("viewBox"), 30000, "photo");
const [, , , h] = svg.getAttribute("viewBox").split(" ").map(Number);
const tap = (y) => {
  const rc = svg.getBoundingClientRect();
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: rc.left + 0.5 * rc.width, clientY: rc.top + (y / h) * rc.height }));
};
const bands = [[605, 1380], [1720, 2050], [2390, 2870]];
const inside = (y) => bands.some(([top, bottom]) => top < y && y < bottom);
const gaps = () => [...svg.querySelectorAll("line.fix-split, line.fix-gap")].map((l) => ({ y: +l.getAttribute("y1"), split: l.classList.contains("fix-split") }));
// The bar counts the systems the red lines make on every page.
const redLines = () => [...document.querySelectorAll("#check-list svg")].reduce((n, x) => n + x.querySelectorAll("line.fix-split").length + 1, 0);
r.systemsBefore = [$("check-systems").textContent, redLines()];
r.gapsBefore = gaps().map((g) => (g.split ? "|" : ".")).join("");
// (homr 1.0 groups this page right: the test then splits the first system itself, as a singer could, to have a change)
const todo = gaps().filter((g) => g.split === inside(g.y));
if (todo.length) for (const g of todo) tap(g.y);
else { const g = gaps().find((x) => !x.split); r.splitByTest = g.y; tap(g.y); }
r.gapsAfter = gaps().map((g) => (g.split ? "|" : ".")).join("");
r.systemsAfter = [$("check-systems").textContent, redLines()];
await shot(false);
r.staffsReadWhileChecking = staffReads;
$("check-done").click();
await waitFor(() => !$("practice").hidden, 900000, "read");
const entry = await waitFor(async () => (await db.all()).find((e) => !e.pending && e.pages?.every(Boolean)), 30000, "saved");
const s = sc.buildScore(entry.pages.map(sc.parsePage));
r.page1 = s.systems.filter((x) => x.page === 0).map((x) => x.staves.length).join(",");
r.pagesRead = pagesRead;
r.hints = entry.systemHints && Object.keys(entry.systemHints).join(",");
r.checkHidden = $("systems-check").hidden && !$("recognise").hidden;
r.checkedKept = entry.systemsChecked === true;
// The panel doesn't send you back to check the systems you've just OK'd.
// (Its parts used to look muddled here, so it offered the fix steps; since
// the v211 reader they don't, so doubtShown is only recorded.)
r.doubtShown = !$("parts-doubt").hidden;
r.lines = s.lines.map((l) => l.label);
r.fixStepHidden = $("doubt-fix-step").hidden;
r.ok = r.firstShown === 1 && r.keepWhileFinding && !r.keepAfterFinding && r.lockedWhileFinding && /^Finding systems: page 2 of 6/.test(r.waitText) && r.doneText === "Green lines look right?" && r.stopGone && r.staffsReadBeforeCheck === 0 && r.staffsReadWhileChecking === 0 && r.pagesShown.split(" | ").length === 6 && r.page1 === (r.splitByTest ? "1,5,3,4" : "6,3,4") && r.pagesRead === 6 && r.hints === "0" && r.checkHidden && r.checkedKept && r.fixStepHidden
  && r.systemsBefore[0] === `${r.systemsBefore[1]} lines of music in all.` && r.systemsAfter[0] === `${r.systemsAfter[1]} lines of music in all.` && r.systemsAfter[1] !== r.systemsBefore[1]
  && /^\d+ so far\.$/.test(r.systemsWhileFinding);
window.result = r;
