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
  r.back = e.pages.join() === "one,," && e.systemsChecked === true && e.found[0].classes[1] === 8 && e.images.length === 3 && (await e.images[1].text())[0] === "y" && e.pending === true && !("key" in e);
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
  // What was folded in is gone from beside it, and the two match.
  const beside = (await raw("partsong-progress", "progress"))[0];
  r.foldedIn = beside.key === (await raw("partscanner", "scores"))[0].pending && !("pages" in beside);
  await db.progress("a", { pages: ["one", "two"] });
  db = await opened();
  e = await db.get("a");
  r.goesOn = e.pages.join() === "one,two" && e.resumes === 2;
  // Read: the score is whole in its own record, and nothing is left beside it.
  await db.put({ ...e, pending: false, title: "Done" });
  await new Promise((s) => setTimeout(s, 300));
  const done = (await raw("partscanner", "scores"))[0];
  r.done = done.pages.join() === "one,two" && done.pending === false && (await raw("partsong-progress", "progress")).length === 0;
  written.length = 0;
  await db.update("a", { played: true });
  r.scoreUpdate = written.join() === "scores" && (await db.get("a")).played === true && (await raw("partscanner", "scores"))[0].pending === false;
  // A scan left unfinished by a version before this one.
  await new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); realPut.call(tx.objectStore("scores"), { id: "b", title: "Old", created: 2, images: [], pages: ["p", null], pending: true, resumes: 1 }); tx.oncomplete = () => { q.result.close(); res(); }; }; });
  db = await opened();
  e = await db.get("b");
  r.fromBeforeFirst = (await db.progress("b", { resumes: 2 })) === false;
  await db.update("b", { resumes: 2 }, () => true);
  written.length = 0;
  await db.progress("b", { pages: ["p", "q"] });
  db = await opened();
  e = await db.get("b");
  r.fromBefore = e.pages.join() === "p,q" && e.resumes === 2 && written.join() === "progress";
  await db.remove("b");
  await new Promise((s) => setTimeout(s, 300));
  r.removed = !(await db.get("b")) && (await raw("partsong-progress", "progress")).length === 0;
  // Two tabs reading the same scan: each one's music is kept, as is what only one of them changed.
  const one = await opened();
  await one.put({ ...scan, id: "t" });
  await one.progress("t", { pages: ["one", null, null] });
  const two = await opened();
  await two.put({ ...(await two.get("t")), resumes: 1 }); // (taken up in the second)
  await two.progress("t", { systemHints: ["by hand"], systemsChecked: true });
  const kept = await one.progress("t", { pages: ["one", "two", null] }); // (told to save the whole of it)
  await one.update("t", { pages: ["one", "two", null] }, () => true);
  e = await (await opened()).get("t");
  r.twoTabs = kept === false && e.pages.join() === "one,two," && e.systemHints?.[0] === "by hand" && e.systemsChecked === true;
  if (!(await two.progress("t", { stopped: true }))) await two.update("t", { stopped: true }, () => true);
  r.twoTabsStopped = (await (await opened()).list()).find((x) => x.id === "t").stopped === true;
  // Read to the end in one: the other, still reading, doesn't write over the score.
  await two.put({ ...e, pages: ["one", "two", "three"], pending: false });
  await one.progress("t", { pages: ["one", null, null] });
  await one.update("t", { pages: ["one", null, null] }, () => true);
  r.finishedKeptFirst = (await (await opened()).get("t")).pages.join() === "one,two,three";
  await one.get("t"); // (and it was opened there meanwhile)
  r.finishedKept = (await one.progress("t", { pages: ["one", null, null] })) === false;
  await one.update("t", { pages: ["one", null, null] }, () => true);
  e = await (await opened()).get("t");
  r.finishedKept &&= e.pages.join() === "one,two,three" && e.pending === false;
  await one.remove("t");
  // A save given up as too slow, tried again by itself once storage is back: it isn't written over the newer one.
  db = await opened();
  await db.put({ ...scan, id: "g" });
  let givenUp = false, failed = false;
  const tx0 = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...a) { if (this.name === "partscanner" && a[1] === "readwrite" && !failed) { failed = givenUp = true; throw new DOMException("restarted", "UnknownError"); } return tx0.apply(this, a); };
  await db.update("g", { images: [photo("o")], pages: ["older"] }, () => !givenUp);
  IDBDatabase.prototype.transaction = tx0;
  r.givenUp = failed && (await (await opened()).get("g")).images.length === 3;
  await db.remove("g");
  // No record (its first save failed): its photos aren't read for nothing.
  let reads = 0;
  const unread = photo("n"); unread.arrayBuffer = () => (reads++, Promise.resolve(new ArrayBuffer(1)));
  await db.update("none", { images: [unread] }, () => true);
  r.notReadForNothing = reads === 0 && !(await db.get("none"));
  // Taken up by a version from before this one, which writes pending: true: its music, not the progress from before it.
  db = await opened();
  await db.put({ ...scan, id: "o" });
  await db.progress("o", { pages: ["older", null, null] });
  await new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); const s = tx.objectStore("scores"); const g = s.get("o"); g.onsuccess = () => realPut.call(s, { ...g.result, pending: true, pages: ["newer", "newer", null] }); tx.oncomplete = () => { q.result.close(); res(); }; }; });
  db = await opened();
  r.olderVersion = (await db.get("o")).pages.join() === "newer,newer,";
  if (!(await db.progress("o", { pages: ["newer", "newer", "newer"] }))) await db.update("o", { pages: ["newer", "newer", "newer"] }, () => true);
  r.olderVersionOn = (await (await opened()).get("o")).pages.join() === "newer,newer,newer";
  await db.remove("o");
  // Progress that can't be read isn't none: the scan doesn't open without its music, nor is it written so.
  db = await opened();
  await db.put({ ...scan, id: "u" });
  await db.progress("u", { pages: ["kept", null, null] });
  const realTx = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...a) { if (this.name === "partsong-progress") throw new DOMException("no", "DataError"); return realTx.apply(this, a); };
  db = await opened();
  r.unreadable = [await db.get("u").then(() => "opened", () => "refused"), (await db.list()).some((x) => x.id === "u" && x.pending)].join();
  db.list && (await db.update("u", { title: "Renamed" }).catch(() => {}));
  IDBDatabase.prototype.transaction = realTx;
  r.unreadableKept = (await (await opened()).get("u")).pages[0] === "kept";
  // Progress can't be kept here at all: the whole scan is written instead, as before.
  db = await opened();
  await db.get("u");
  IDBObjectStore.prototype.put = function (v) { if (this.name === "progress") throw new DOMException("no", "DataError"); return realPut.call(this, v); };
  if (!(await db.progress("u", { pages: ["kept", "more", null] }))) await db.update("u", { pages: ["kept", "more", null] }, () => true);
  IDBObjectStore.prototype.put = function (v) { written.push(this.name); return realPut.call(this, v); };
  r.wholeInstead = (await (await opened()).get("u")).pages.join() === "kept,more,";
  await db.remove("u");
  // Nor opened at all (the scan is still saved, and opens).
  const realOpen = indexedDB.open.bind(indexedDB);
  indexedDB.open = (name, v) => { if (name === "partsong-progress") throw new DOMException("no", "SecurityError"); return realOpen(name, v); };
  db = await opened();
  await db.put({ ...scan, id: "w" });
  const apart = await db.progress("w", { pages: ["w", null, null] });
  await db.update("w", { pages: ["w", null, null] }, () => true);
  db = await opened();
  r.neverOpens = apart === false && (await db.get("w")).pages[0] === "w" && (await db.list()).find((x) => x.id === "w").nDone === 1;
  indexedDB.open = realOpen;
  await db.remove("w");
  // Storage that never answers: the read isn't held up for good, and scores still open.
  db = await opened();
  await db.put({ ...scan, id: "c" });
  const answers = IDBDatabase.prototype.transaction;
  const silent = { get: () => ({}), getAll: () => ({}), put: () => ({}), delete: () => ({}) };
  IDBDatabase.prototype.transaction = function (...a) { return this.name === "partsong-progress" ? { objectStore: () => silent } : answers.apply(this, a); };
  const t = performance.now();
  r.unanswered = [await db.progress("c", { pages: ["n"] }).then(() => "saved", (x) => x.message), Math.round((performance.now() - t) / 1000)];
  r.stillOpens = (await db.get("a")).title === "Done" && (await db.list()).length === 2;
  IDBDatabase.prototype.transaction = answers;
  await db.progress("c", { pages: ["n", null, null] });
  r.answersAgain = (await db.get("c")).pages[0] === "n";
} catch (e) {
  r.error = `${e.stack ?? e}`;
}
IDBObjectStore.prototype.put = realPut;
r.ok = !r.error && Object.entries(r).every(([k, v]) => k === "unreadable" ? v === "refused,true" : k === "unanswered" ? v[0] === "storage didn't answer" && v[1] === 10 : v === true);
window.result = r;
