// A browser that won't store the music reader (cache.put failing, as Chrome
// did with "NotFoundError" on Android and Linux, v375-377).
// ?nostore: every write refused. The check before downloading finds it, and
//   the read stops at once with nothing downloaded (no data spent).
// ?nostore=later: the check passes but the pieces are refused. They're kept
//   in memory, and that one reader reads the notes and a second score too
//   (no second download). Then a read stopped at once loses that reader, and
//   reading again downloads without the "last time" notice (it's this visit).
// ?nostore=later&notkept: the next visit, after that. The first tap says the
//   reader wasn't kept and downloads nothing; tapping again reads.
//   CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs "http://localhost:8765/index.html?nostore" out.json 900 tests/drive-nostore.js
//   DESKTOP=1 CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs "http://localhost:8765/index.html?nostore=later" out.json 900 tests/drive-nostore.js
//   INIT_SCRIPT='localStorage.setItem("partsong-reader-not-kept", "1")' DESKTOP=1 CHROME_FLAGS=--mute-audio node scripts/headless-test.mjs "http://localhost:8765/index.html?nostore=later&notkept" out.json 900 tests/drive-nostore.js
//   (DESKTOP=1 for both: the phone the harness acts is taken for an iPad,
//   where nothing is held in memory)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label + " | " + $("status").textContent); };
const q = new URLSearchParams(location.search);
const mode = q.has("notkept") ? "next visit" : q.get("nostore") === "later" ? "later" : "all";
await caches.delete("partscanner-models-v1");
// (The earlier visit's flag is set before the page opens: INIT_SCRIPT, above.)
const seen = { kept: 0, readers: 0, downloading: false };
const events = [];
window.goatcounter = { count: (e) => events.push(e.path) };
const log = console.log;
console.log = (...a) => { const t = a.join(" "); if (/Couldn't store the reader/.test(t)) seen.kept++; if (/WASM threads/.test(t)) seen.readers++; log(...a); };
new MutationObserver(() => { if (/Downloading music reader/.test($("status").textContent)) seen.downloading = true; }).observe($("status"), { childList: true, characterData: true, subtree: true });
const failed = () => /couldn't be kept|didn't keep/.test($("status").textContent);
const addPages = async (files) => {
  $("new-scan").click();
  await waitFor(() => !$("scan").hidden, 10000, "scan");
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(new File([await (await fetch("/testdata/" + f)).blob()], f, { type: "image/jpeg" }));
  $("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
  await waitFor(() => !$("recognise").disabled, 60000, "pages added");
};
const read = async () => {
  $("recognise").click();
  await sleep(300);
  await waitFor(() => !$("check-done").hidden || !$("read-step").hidden || failed(), 900000, "systems found"); // (the check: only when the systems differ)
  if (!$("check-done").hidden) $("check-done").click();
  await waitFor(() => !$("practice").hidden || failed(), 900000, "read");
  return !$("practice").hidden;
};
await sleep(500);
const r = { mode };
await addPages(["cam_0_exif1.jpg", "cam_1_exif1.jpg"]);
r.first = await read();
r.status = $("status").textContent;
r.downloadedFirst = seen.downloading;
if (mode === "next visit") {
  r.second = await read(); // tapping again
} else if (mode === "later" && r.first) {
  $("back").click();
  await sleep(800);
  await addPages(["cam_0_exif1.jpg"]);
  r.second = await read();
  $("back").click();
  await sleep(800);
  await addPages(["cam_1_exif1.jpg"]);
  $("recognise").click(); // and Stop reading
  await sleep(1500);
  $("recognise").click();
  await waitFor(() => /Stopped/.test($("status").textContent), 30000, "stopped");
  r.third = await read();
  r.thirdStatus = $("status").textContent;
}
r.stored = (await (await caches.open("partscanner-models-v1")).keys()).length;
Object.assign(r, seen);
r.pageCounts = events.filter((p) => p.startsWith("read-pages"));
r.ok = r.stored === 0 && {
  all: !r.first && failed() && !seen.downloading && seen.kept === 0 && !r.pageCounts.length,
  later: r.first && r.second && r.third && seen.kept === 2 && seen.readers === 2 && r.pageCounts.join() === "read-pages (Mac): ok, 2 pages,read-pages (Mac): ok, 1 page,read-pages (Mac): ok, 1 page",
  "next visit": !r.first && /didn't keep the music reader last time/.test(r.status) && !r.downloadedFirst && r.second && seen.kept === 1,
}[mode];
window.result = r;
