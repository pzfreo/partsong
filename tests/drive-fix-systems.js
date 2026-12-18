// Check and fix systems: on a page the reader grouped wrongly, tap the gaps
// between staves to add or remove splits until they match the systems below;
// Read again reads that page (only) with those systems, kept with the score. Uses ?fixpdf= (default: There was a
// tree, page 1, whose piano the reader left out of the choir's systems until v562; homr 1.0's grouping gets
// it right, and then the test splits the first system in two, as a singer could, so there is a change to read).
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const db = await import("/db.js");
const sc = await import("/score.js");
await sleep(500);
const pdfPath = new URLSearchParams(location.search).get("fixpdf") || "/testdata/tree.pdf";
const pdf = new File([await (await fetch(pdfPath)).blob()], "score.pdf", { type: "application/pdf" });
const dt = new DataTransfer(); dt.items.add(pdf);
$("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change"));
// A PDF opens on its pages (step 1 of 3); reading starts with Read music.
await waitFor(() => /^Check the pages/.test($("status").textContent), 120000, "pages added");
$("recognise").click();
await waitFor(() => !$("practice").hidden, 1500000, "read");
const saved = async () => waitFor(async () => (await db.all()).find((e) => !e.pending && e.pages?.every(Boolean)), 30000, "saved");
let entry = await saved();
const layout = (e) => sc.buildScore(e.pages.map(sc.parsePage)).systems.filter((s) => s.page === 0).map((s) => s.staves.length);
const r = { before: layout(entry), pagesBefore: entry.pages.slice() };
const svgs = [...document.querySelectorAll("#photo-list .page svg")];
await waitFor(() => svgs[0].getAttribute("viewBox"), 30000, "photo");
$("start-fix").click();
await sleep(300);
r.bar = !$("fix-bar").hidden;
const svg = svgs[0];
const [, , w, h] = svg.getAttribute("viewBox").split(" ").map(Number);
const tap = (y) => {
  const rc = svg.getBoundingClientRect();
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: rc.left + 0.5 * rc.width, clientY: rc.top + (y / h) * rc.height }));
};
// The systems page 1 should have (photo y ranges): a gap is a split when it
// falls between two of them, and is tapped where the page shows otherwise.
const bands = JSON.parse(new URLSearchParams(location.search).get("bands") || "[[605,1380],[1720,2050],[2390,2870]]");
const inside = (y) => bands.some(([top, bottom]) => top < y && y < bottom);
const gaps = () => [...svg.querySelectorAll("line.fix-split, line.fix-gap")].map((l) => ({ y: +l.getAttribute("y1"), split: l.classList.contains("fix-split") }));
// The bar counts the systems the red lines make on every page.
const redLines = () => [...document.querySelectorAll("#photo-list .page svg")].reduce((n, x) => n + x.querySelectorAll("line.fix-split").length + (x.querySelector("line.fix-split, line.fix-gap") ? 1 : 0), 0);
r.systemsBefore = [$("fix-systems").textContent, redLines()];
r.barsShown = [$("fix-bars").textContent, sc.buildScore(entry.pages.map(sc.parsePage)).measures.length];
r.gapsBefore = gaps().map((g) => (g.split ? "|" : ".")).join("");
const todo = gaps().filter((g) => g.split === inside(g.y));
if (todo.length) for (const g of todo) tap(g.y);
else { const g = gaps().find((x) => !x.split); r.splitByTest = g.y; tap(g.y); }
await sleep(200);
r.gapsAfter = gaps().map((g) => (g.split ? "|" : ".")).join("");
r.systemsAfter = [$("fix-systems").textContent, redLines()];
r.wanted = gaps().map((g) => (inside(g.y) && g.y !== r.splitByTest ? "." : "|")).join("");
await shot(false);
$("fix-done").click();
await waitFor(() => !$("scan").hidden, 5000, "reading");
await waitFor(() => !$("practice").hidden, 900000, "read again");
await sleep(500);
entry = await saved();
r.after = layout(entry);
{
  const s = sc.buildScore(entry.pages.map(sc.parsePage));
  r.page1 = s.systems.filter((y) => y.page === 0).map((y) => `bars ${y.bars[0].number}-${y.bars.at(-1).number} (${y.bars.map((b) => b.length).join(",")}) x ${Math.round(y.box.x0)}-${Math.round(y.box.x1)}: ${y.staves.length} staves`);
}
r.hints = entry.systemHints && Object.keys(entry.systemHints);
r.otherPagesKept = entry.pages.slice(1).every((x, i) => x === r.pagesBefore[i + 1]);
r.page1Changed = entry.pages[0] !== r.pagesBefore[0];
delete r.pagesBefore;
// Read again with nothing changed closes without reading.
$("start-fix").click();
await sleep(300);
$("fix-done").click();
r.unchangedStartedReading = await waitFor(() => !$("scan").hidden, 3000, "reading").then(() => true, () => false);
window.result = r;
