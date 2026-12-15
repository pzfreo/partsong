// An unfinished scan's progress is kept apart from its photos (db.js): what is
// written for each page read, and what is found again after the page is closed.
// Run against http://localhost:8765/privacy.html (any page but the app's).
const r = {};
const raw = (name, store) => new Promise((res, rej) => { const q = indexedDB.open(name, 1); q.onerror = () => rej(q.error); q.onsuccess = () => { const g = q.result.transaction(store).objectStore(store).getAll(); g.onsuccess = () => { q.result.close(); res(g.result); }; }; });
const photo = (c) => new Blob([c.repeat(1000)], { type: "image/jpeg" });
const written = [];
const realPut = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (v) { written.push(this.name); return realPut.call(this, v); };
let n = 0;
const opened = () => import(`/db.js?opening=${++n}`); // (as a page opened afresh)
try {
  let db = await opened();
  const scan = { id: "a", title: "Scan", created: 1, images: [photo("x"), photo("y"), photo("z")], pages: [null, null, null], pending: true, resumes: 0, found: [null, null, null] };
  await db.put(scan);
  written.length = 0;
  await db.progress("a", { found: [{ systems: [1], classes: new Uint8Array([7, 8]) }, null, null], resumes: 0 });
  await db.progress("a", { pages: ["one", null, null], systemsChecked: true });
  r.photosLeftAlone = written.join() === "progress,progress";
  r.recordAsItWas = (await raw("partscanner", "scores"))[0].pages.every((p) => p === null);
  // The page closed and opened again.
  db = await opened();
  let e = await db.get("a");
  r.back = e.pages.join() === "one,," && e.systemsChecked === true && e.found[0].classes[1] === 8 && e.images.length === 3 && (await e.images[1].text())[0] === "y" && !("saveKey" in e) && !("key" in e);
  const row = (await db.list(true))[0];
  r.row = row.nDone === 1 && row.nPages === 3 && row.pending === true && !!row.thumb;
  r.all = (await db.all())[0].pages[0] === "one";
  // Stopped, then a page left out: its photo goes from the record, the rest of the progress goes in with it.
  await db.progress("a", { stopped: true });
  r.stopped = (await db.list())[0].stopped === true;
  await db.progress("a", { stopped: false, resumes: 2 });
  await db.update("a", { images: e.images.slice(1), pages: ["one", null] });
  db = await opened();
  e = await db.get("a");
  r.leftOut = e.images.length === 2 && e.pages.length === 2 && e.resumes === 2 && e.systemsChecked === true && e.stopped === false;
  // Progress from before that is another's: not put in, and written over.
  const old = (await raw("partsong-progress", "progress"))[0];
  r.overtaken = old.key !== (await raw("partscanner", "scores"))[0].saveKey && (await db.get("a")).pages.length === 2;
  await db.progress("a", { pages: ["one", "two"] });
  db = await opened();
  e = await db.get("a");
  r.goesOn = e.pages.join() === "one,two" && e.resumes === 2;
  // Read: the score is whole in its own record, and nothing is left beside it.
  await db.put({ ...e, pending: false, title: "Done" });
  await new Promise((s) => setTimeout(s, 300));
  const done = (await raw("partscanner", "scores"))[0];
  r.done = done.pages.join() === "one,two" && done.pending === false && !("saveKey" in done) && (await raw("partsong-progress", "progress")).length === 0;
  written.length = 0;
  await db.update("a", { played: true });
  r.scoreUpdate = written.join() === "scores" && (await db.get("a")).played === true && !("saveKey" in (await raw("partscanner", "scores"))[0]);
  // A scan left unfinished by a version before this one.
  await new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); realPut.call(tx.objectStore("scores"), { id: "b", title: "Old", created: 2, images: [], pages: ["p", null], pending: true, resumes: 1 }); tx.oncomplete = () => { q.result.close(); res(); }; }; });
  db = await opened();
  e = await db.get("b");
  await db.progress("b", { resumes: 2 });
  written.length = 0;
  await db.progress("b", { pages: ["p", "q"] });
  db = await opened();
  e = await db.get("b");
  r.fromBefore = e.pages.join() === "p,q" && e.resumes === 2 && written.join() === "progress";
  await db.remove("b");
  await new Promise((s) => setTimeout(s, 300));
  r.removed = !(await db.get("b")) && (await raw("partsong-progress", "progress")).length === 0;
  // Storage that never answers: the read isn't held up for good, and scores still open.
  db = await opened();
  await db.put({ ...scan, id: "c" });
  const realOpen = indexedDB.open.bind(indexedDB);
  indexedDB.open = (name, v) => (name === "partsong-progress" ? {} : realOpen(name, v));
  const t = performance.now();
  r.unanswered = [await db.progress("c", { pages: ["n"] }).then(() => "saved", (x) => x.message), Math.round((performance.now() - t) / 1000)];
  r.stillOpens = (await db.get("c")).images.length === 3 && (await db.list()).length === 2;
  indexedDB.open = realOpen;
  await db.progress("c", { pages: ["n", null, null] });
  r.answersAgain = (await db.get("c")).pages[0] === "n";
} catch (e) {
  r.error = `${e.stack ?? e}`;
}
IDBObjectStore.prototype.put = realPut;
r.ok = !r.error && Object.entries(r).every(([k, v]) => k === "unanswered" ? v[0] === "storage didn't answer" && v[1] === 10 : v === true);
window.result = r;
