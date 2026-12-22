// A photo of an open book, where the reader reads the left page and says what's
// beside it (homr 1.0): held upright, it's two pages too; a score saved with only
// the left page read (18 to 22 Dec) gets the right one on Read again, its marks
// kept; and a new photo of one page that shows two leaves the score as it was.
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label + " | " + $("status").textContent + " | " + JSON.stringify(r)); };
const r = {};
window.manualCheck = true; // (headless-test.mjs presses Read music at the check itself, unless told not to)
const db = await import("/db.js");
const { parsePage, buildScore } = await import("/score.js");
await sleep(500);
const blob = async (name) => (await fetch("/testdata/" + name)).blob();
const xml = async (i) => (await fetch(`/testdata/huron_${i}.musicxml`)).text();
const barsIn = (x) => (/<part id=[^>]*>([\s\S]*?)<\/part>/.exec(x)?.[1].match(/<measure /g) ?? []).length;
const want = barsIn(await xml(0)) + barsIn(await xml(1));
const put = (input, blob, name) => { const dt = new DataTransfer(); dt.items.add(new File([blob], name, { type: blob.type })); input.files = dt.files; input.dispatchEvent(new Event("change")); };
const read = async () => { await waitFor(() => { if (!$("check-done").hidden && !$("systems-check").hidden) { r.said ??= $("check-intro").textContent; $("check-done").click(); } return !$("practice").hidden; }, 600000, "read"); await sleep(1000); };
const of = (e) => ({ pages: e.pages.length, bars: e.pages.reduce((n, x) => n + barsIn(x), 0) });
const scores = async () => (await db.all()).filter((e) => !e.pending);

// 1. The book across an upright photo, a desk around it.
const c = new OffscreenCanvas(3024, 4032), g = c.getContext("2d");
g.fillStyle = "#8a7d6b"; g.fillRect(0, 0, 3024, 4032);
for (const i of [0, 1]) { const b = await createImageBitmap(await blob(`huron_${i}.png`)); const w = 1480, h = Math.round((w * b.height) / b.width); g.drawImage(b, 25 + i * 1490, 900, w, h); b.close(); }
$("new-scan").click();
await waitFor(() => !$("scan").hidden, 10000, "scan");
put($("gallery"), await c.convertToBlob({ type: "image/jpeg", quality: 0.92 }), "upright.jpg");
await waitFor(() => !$("recognise").disabled, 60000, "added");
$("recognise").click();
await read();
r.upright = of((await scores())[0]);
r.uprightSaid = r.said; delete r.said;
await shot(false);

// 2. Saved with its left page only, the lower staff marked: Read again.
const left = await xml(0), spread = await blob("landscape-spread.jpg");
const small = buildScore([left].map((x) => parsePage(x)));
const manual = Object.fromEntries(small.systems.map((s) => [s.index, s.staves[1].lines[0]]));
await db.put({ id: "half", title: "half", created: 9, pages: [left], images: [spread], played: true, layout: 5, manual, markedStaff: Object.fromEntries(small.systems.map((s) => [s.index, s.staves[1].key])), readBy: { version: "v600", device: "", browser: "", at: 1 } });
const open = async (id) => { if ($("home").hidden) { $("back").click(); await waitFor(() => !$("home").hidden, 5000, "home"); } await sleep(500); (await waitFor(() => document.querySelector(`#library li[data-id="${id}"] button`), 5000, id)).click(); await waitFor(() => !$("practice").hidden, 10000, id); await sleep(500); };
await open("half");
$("read-again").click(); await sleep(500);
await read();
const again = await db.get("half"), now = buildScore(again.pages.map((x) => parsePage(x)));
r.again = of(again);
r.marks = now.systems.map((s) => s.staves.findIndex((t) => t.lines.includes(again.manual[s.index])) + 1).join();
r.toast = $("toast").textContent;
await shot(false);

// 3. A new photo of page 2 that shows the open book.
const bad = left.replace(/<measure number="22"[\s\S]*?<\/measure>/, "");
await db.put({ id: "two", title: "two", created: 10, pages: [left, bad], images: [await blob("huron_0.png"), await blob("huron_0.png")], played: true, layout: 5, doubts: [1], doubtsInPdf: [], readBy: { version: "v637", device: "", browser: "", at: 1 } });
await open("two");
put($("doubt-note").querySelector("input"), spread, "new.jpg");
r.retake = await waitFor(() => /^The new photo/.test($("status").textContent.trim()) && $("status").textContent.trim(), 200000, "said");
const kept = await db.get("two");
r.kept = kept.pages.length === 2 && kept.pages[1] === bad;
await shot(false);
r.ok = r.upright.pages === 2 && Math.abs(r.upright.bars - want) <= 2 && /now pages 1 and 2/.test(r.uprightSaid) && r.again.pages === 2 && r.again.bars === want && /^2,2,2,2,/.test(r.marks) && /^Your part isn't marked in 3 lines/.test(r.toast) && r.kept;
window.result = r;
