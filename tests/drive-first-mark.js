// Where every line of music has the same staves and clefs, the first mark goes on
// that staff in them all (a report, 22 Dec: 1 line of 19 marked, no part picked out in the
// rest); a tap on another line then changes only that one; and a score an older
// reader read, with pages whose staves disagree, offers to read it again.
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label); };
const db = await import("/db.js");
const { parsePage, buildScore } = await import("/score.js");
const counts = [];
window.goatcounter = { count: (c) => counts.push(c.path) };
// Pages of `lines` systems of `staves` staves with 3 bars each; the top staff of
// a line in `divided` has two voices, and `short` leaves a page's 2nd staff a bar short.
const page = (lines, staves, { divided = [], short = false } = {}) => {
  const parts = [...Array(staves).keys()].map((s) => {
    let bars = "";
    for (let b = 0; b < lines * 3 - (short && s === 1 ? 1 : 0); b++) {
      const line = Math.floor(b / 3), y = 200 + line * 700 + s * 150, x = 200 + (b % 3) * 600;
      const note = (step, voice) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><voice>${voice}</voice><type>whole</type></note>`;
      bars += `<measure number="${b + 1}">${b % 3 === 0 && b ? '<print new-system="yes"/>' : ""}${b === 0 ? `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>` : ""}${note("CDEF"[s], 1).replace("<note>", `<note default-x="${x}" default-y="${-y}">`)}${divided.includes(line) && s === 0 ? `<backup><duration>4</duration></backup>${note("A", 2)}` : ""}</measure>`;
    }
    return `<part id="P${s + 1}">${bars}</part>`;
  });
  return `<?xml version="1.0"?><score-partwise version="4.0"><part-list>${parts.map((_, s) => `<score-part id="P${s + 1}"><part-name>Voice</part-name></score-part>`).join("")}</part-list>${parts.join("")}</score-partwise>`;
};
const r = {};
// A real score with its pages: If ye love me, one of the site's own.
await sleep(500);
const open = async () => {
  const f = new File([await (await fetch("/scores/if-ye-love-me.partsong.pdf")).blob()], "a.partsong.pdf", { type: "application/pdf" });
  const dt = new DataTransfer(); dt.items.add(f); $("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor(() => !$("practice").hidden, 30000, "opened");
};
await open();
const svgs = () => [...document.querySelectorAll("#photo-list .page svg")];
await waitFor(() => svgs().length && svgs().every((s) => s.getAttribute("viewBox")), 30000, "photos");
const entry = async () => (await db.all())[0];
const first = await entry();
const score = buildScore(first.pages.map((x) => parsePage(x)));
const tap = async (sys, staff) => {
  const svg = svgs()[sys.page], [, , w, h] = svg.getAttribute("viewBox").split(" ").map(Number), b = svg.getBoundingClientRect();
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: b.left + ((sys.box.x0 + sys.box.x1) / 2 / w) * b.width, clientY: b.top + ((staff.y0 + staff.y1) / 2 / h) * b.height }));
  await sleep(150);
  return { ...(await entry()).manual };
};
r.vary = score.partsVary;
r.systems = score.systems.map((s) => s.staves.map((t) => `${t.key}:${t.lines}`).join(" "));
if (!$("start-markup").offsetParent) $("settings")?.click();
$("start-markup").click(); await sleep(400);
const one = score.systems[0], two = score.systems[1], third = one.staves[2];
const marked = await tap(one, third);
r.first = Object.keys(marked).map(Number);
r.expected = score.systems.map((s) => s.index);
r.onStaff = r.first.every((i) => score.systems[i].staves.find((t) => t.key === third.key).lines.includes(marked[i]));
r.shaded = document.querySelectorAll("#photo-list rect.mark").length;
await shot(false);
const other = await tap(two, two.staves[1]); // another staff on line 2: that line only
r.onlyThatLine = two.staves[1].lines.includes(other[1]) && Object.keys(marked).filter((k) => k !== "1").every((k) => other[k] === marked[k]);
const un = await tap(one, third); // (no longer the first mark: this line only)
r.unmarksOne = !(0 in un) && Object.keys(un).length === r.first.length - 1;
$("markup-done").click(); await sleep(400);
$("clear-marks").click(); await sleep(100); $("clear-marks").click(); await sleep(200);
$("start-markup").click(); await sleep(400);
await tap(one, third);
let steps = 1, m;
do { m = await tap(one, third); steps++; } while (Object.keys(m).length && steps < 5); // straight after: all of them
r.againUnmarksAll = Object.keys(m).length === 0 && steps - 1 === third.lines.length;
$("markup-done").click(); await sleep(400);

// Three staves for tenors and basses, then three for sopranos and altos
// (Angelus), or a part whose clef changes from page to page: that line only.
// (One at a time: a small server refuses this many at once.)
const each = async (n, get) => { const out = []; for (let i = 0; i < n; i++) out.push(await get(i)); return out; };
const others = [["ang", await each(6, async (i) => (await fetch(`/testdata/angelus_${i}.musicxml`)).text()), await each(6, async (i) => (await fetch(`/testdata/angelus_${i}.png`)).blob())],
  ["clef", [first.pages[0], first.pages[1].replace("<sign>G</sign>", "<sign>F</sign>")], first.images]];
r.others = {};
const goTo = async (id) => {
  if ($("home").hidden) { $("back").click(); await waitFor(() => !$("home").hidden, 5000, "home"); }
  await sleep(500);
  await waitFor(() => document.querySelector(`#library li[data-id="${id}"] button`), 5000, id).then((b) => b.click());
  await waitFor(() => !$("practice").hidden, 10000, id); await sleep(500);
};
for (const [id, pages, images] of others) {
  await db.put({ id, title: id, created: 2, pages, images, played: true });
  await goTo(id);
  await waitFor(() => svgs().length === pages.length && svgs().every((s) => s.getAttribute("viewBox")), 30000, "photos");
  $("start-markup").click(); await sleep(400);
  const sys = buildScore(pages.map((x) => parsePage(x))).systems.find((s) => s.page === 1);
  const svg = svgs()[1], [, , w, h] = svg.getAttribute("viewBox").split(" ").map(Number), b = svg.getBoundingClientRect(), st = sys.staves[1];
  svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: b.left + ((sys.box.x0 + sys.box.x1) / 2 / w) * b.width, clientY: b.top + ((st.y0 + st.y1) / 2 / h) * b.height }));
  await sleep(200);
  r.others[id] = Object.keys((await db.all()).find((e) => e.id === id).manual ?? {}).join() === String(sys.index);
  $("markup-done").click(); await sleep(400);
}

// Read again offered: by version, by the staves agreeing, not when locked, once.
const seed = async (id, readBy, pages, more = {}) => {
  await db.put({ id, title: id, created: 1, pages, images: first.images.slice(0, pages.length), played: true, readBy: readBy && { version: readBy, device: "Android", browser: "", at: 1 }, ...more });
};
const good = page(2, 4, { divided: [1] }), bad = page(2, 4, { short: true });
await seed("old", "v513", [bad, bad]);
await seed("older", undefined, [bad]);
await seed("old-good", "v513", [good]);
await seed("new", "v567", [bad]);
await seed("test", "638_test", [bad]);
await seed("locked", "v513", [bad], { locked: true });
r.notes = {};
const show = async (id) => {
  await goTo(id);
  return $("doubt-note").hidden ? "" : $("doubt-note").textContent;
};
for (const id of ["old", "older", "old-good", "new", "test", "locked"]) r.notes[id] = await show(id);
await show("old");
await shot(false);
[...$("doubt-note").querySelectorAll("button")].find((b) => b.textContent === "Not now").click();
r.hiddenAfter = $("doubt-note").hidden && $("doubt-note-pane").hidden;
r.stillGone = await show("old");
await show("older");
[...$("doubt-note").querySelectorAll("button")].find((b) => b.textContent === "Read again").click();
await sleep(500);
r.reading = !$("scan").hidden;
r.counts = counts.filter((c) => /read-again-offered/.test(c));
const N = "Partsong reads music better than when this score was read. ", E = " may have wrong notes. Read again · Not now";
r.ok = r.first.length > 1 && r.first.join() === r.expected.join() && r.onStaff && r.shaded === r.first.length && r.onlyThatLine && r.unmarksOne && r.againUnmarksAll && r.others.ang && r.others.clef &&
  r.notes.old === `${N}Pages 1 and 2${E}` && r.notes.older === `${N}Page 1${E}` && !r.notes["old-good"] && !r.notes.new && !r.notes.test && !r.notes.locked && r.hiddenAfter && r.stillGone === "" && r.reading;
window.result = r;
