// The iPhone app hands every page to its reader at the start of a read (app.js,
// readAhead): iOS stops the page while the singer is in another app. Run with
// an iPhone USER_AGENT and INIT_SCRIPT="$(cat tests/read-ahead-init.js)" at
// http://127.0.0.1:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(50); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const db = await import("/db.js");
const note = '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>';
const music = (n) => ({ type: "result", ms: 1, xml: `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>P${n}</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${note}</measure></part></score-partwise>` });
async function begin(title, pages, found) {
  window.asked.length = window.layouts.length = 0;
  if ($("scan").hidden) $("new-scan").click();
  await waitFor(() => !$("scan").hidden, 5000, "scan screen");
  const dt = new DataTransfer();
  for (let i = 0; i < pages; i++) {
    const c = Object.assign(document.createElement("canvas"), { width: 1000, height: 1400 });
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, 1000, 1400);
    x.fillStyle = "#000"; for (let k = 0; k <= i; k++) x.fillRect(100, 100 + k * 20, 800, 2);
    dt.items.add(new File([await new Promise((r) => c.toBlob(r, "image/png"))], `p${i}.png`, { type: "image/png" }));
  }
  $("gallery").files = dt.files;
  $("gallery").dispatchEvent(new Event("change"));
  await waitFor(() => !$("recognise").disabled && document.querySelectorAll("#pages img").length === pages, 20000, "pages added");
  $("scan-name").value = title;
  $("recognise").click();
  await found?.();
  await waitFor(() => {
    if (!$("check-done").hidden && $("check-done").onclick) $("check-done").click();
    return window.asked.length === pages;
  }, 20000, "every page asked for");
}
const r = {};
await sleep(500);

// Five pages, all asked for before any is answered, in order; the second has
// no music; the rest come while the first is still the one shown.
// So are their systems, before that: the warning goes once iOS lets the app go on.
window.hold = true;
let handOver;
window.handing = new Promise((done) => (handOver = done));
await begin("Ahead", 5, async () => {
  // (iOS has agreed, but not every page is handed over: the singer is still asked to stay)
  await waitFor(() => window.layouts.length === 1, 10000, "the first page's systems asked for");
  window.PartsongNativeReader.on = true;
  await sleep(1500);
  r.stay = window.layouts.length === 1 && !$("check-keep").hidden;
  window.PartsongNativeReader.on = false;
  window.handing = undefined;
  handOver();
  await waitFor(() => window.layouts.length === 5, 10000, "every page's systems asked for");
  r.layoutsAhead = window.layouts.every((l) => l.ahead === true);
  window.layouts[0].answer();
  await waitFor(() => !$("systems-check").hidden, 5000, "the first page to check");
  await sleep(1200);
  r.keep = [!$("check-keep").hidden];
  window.PartsongNativeReader.on = true;
  await sleep(1500);
  r.keep.push($("check-keep").hidden);
  window.PartsongNativeReader.on = false;
  await sleep(1500);
  r.keep.push(!$("check-keep").hidden, $("check-done").hidden);
  window.layouts.slice(1).forEach((l) => l.answer());
  window.hold = false;
  await waitFor(() => !$("check-done").hidden, 5000, "all found");
  await sleep(1500);
  r.keep.push($("check-keep").hidden);
});
r.steps = window.steps.join();
r.allAhead = window.asked.every((a) => a.ahead === true);
r.order = window.asked.map((a) => a.id).every((id, i, all) => !i || id === all[i - 1] + 1);
r.hint = [!$("read-hint").hidden, $("read-away").hidden];
window.PartsongNativeReader.on = true;
await sleep(1500);
r.hintOnceItGoesOn = [$("read-hint").hidden, !$("read-away").hidden, $("read-away-ask").hidden, $("read-away-text").textContent];
window.PartsongNativeReader.on = false;
await sleep(1500);
r.hintOnceItDoesnt = [!$("read-hint").hidden, $("read-away").hidden];
const [one, cover, ...rest] = [...window.asked];
rest.forEach((a, i) => a.answer(music(i + 3)));
cover.answer({ type: "error", msg: "No noteheads or clefs found" });
await sleep(500);
r.waitsForTheFirst = /Page 1 of 5/.test($("status").textContent);
one.answer(music(1));
await waitFor(() => !$("practice").hidden, 20000, "score");
let e = (await db.all()).find((x) => x.title === "Ahead");
r.read = e.pages.map((p) => p?.match(/<part-name>(P\d)/)?.[1]).join();
r.photos = e.images?.length ?? (await db.get?.(e.id))?.images?.length ?? null;

// Stopped after the first of three: nothing more is taken; Read music asks for the two left.
$("back").click();
await waitFor(() => $("practice").hidden, 5000, "library");
await begin("Stopped", 3);
window.asked[0].answer(music(1));
await waitFor(() => /Page 2 of 3/.test($("status").textContent), 5000, "page 2");
await sleep(1600);
$("recognise").click();
await waitFor(() => /Stopped after 1 of 3/.test($("status").textContent), 5000, "stopped");
window.asked.length = 0;
$("recognise").click();
await waitFor(() => window.asked.length === 2, 5000, "the two left");
// One of them fails: the read says so, and the reader is let go.
window.asked[1].answer(music(3));
window.asked[0].answer({ type: "error", msg: "something broke" });
await waitFor(() => /Couldn't read page 2/.test($("status").textContent), 5000, "failed");
r.failed = $("status").textContent.split("\n")[0];
window.asked.length = 0;
$("recognise").click();
await waitFor(() => window.asked.length === 2, 5000, "asked again");
window.asked.forEach((a, i) => a.answer(music(i + 2)));
await waitFor(() => !$("practice").hidden, 20000, "second score");
e = (await db.all()).find((x) => x.title === "Stopped");
r.readAfter = e.pages.map((p) => p?.match(/<part-name>(P\d)/)?.[1]).join();

r.ok = r.stay && r.layoutsAhead && r.keep.every(Boolean) && r.steps === "finding 0/5,reading 0/5" && r.allAhead && r.order && r.hint.every(Boolean) && r.hintOnceItGoesOn.slice(0, 3).every(Boolean) && r.hintOnceItDoesnt.every(Boolean) &&
  r.waitsForTheFirst && r.read === "P1,P3,P4,P5" && r.readAfter === "P1,P2,P3";
window.result = r;
