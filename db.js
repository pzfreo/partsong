// Score library in IndexedDB: recognised MusicXML pages, the original photos
// and practice settings, one record per score.
//
// Photos are stored as bytes, not Blobs: Safari on iPhones keeps a stored
// Blob in a separate file it can lose, and then hands back a Blob that can't
// be read ("An error occurred reading the Blob argument"). Callers still put
// and get Blobs; older records that hold Blobs read as before (test for a
// Blob first: Blobs have a bytes() method too).

const DB_NAME = "partscanner";
const STORE = "scores";
const LEGACY_KEY = "partscanner.library.v1"; // localStorage, before photos were kept

// How far an unfinished scan has got (its music so far, the systems found):
// one small record a scan, in a database of its own, so that each page read
// doesn't write the scan's photos again. In the same record as the photos, a
// page's few kB had every photo read out of storage and written back: 24
// photos (155 MB) took an iPhone SE's storage process to its 840 MB limit in a
// few pages, and the read stopped there. all(), list() and get() give a scan
// with its progress put in.
const PROGRESS_NAME = "partsong-progress";

// A database of one store: run(mode, fn) on it.
function database(name, storeName, ready = (db) => db) {
  let dbPromise;

  // Forget a connection only if it's still the current one: a stale one closing
  // later mustn't drop the fresh one opened in its place.
  function forget(p) {
    if (dbPromise === p) dbPromise = undefined;
  }

  function open() {
    if (dbPromise) return dbPromise;
    const p = (dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(storeName, { keyPath: "id" });
      req.onsuccess = () => {
        const db = req.result;
        // Safari closes the connection of a page left in the background; open
        // a fresh one next time rather than keep using the closed one.
        db.onclose = () => forget(p);
        db.onversionchange = () => {
          db.close();
          forget(p);
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }).then(ready));
    p.catch(() => forget(p));
    return p;
  }

  // Calls failing together share one reopen; the old connection is closed.
  async function run(mode, fn) {
    const p = open();
    try {
      return await transact(await p, storeName, mode, fn);
    } catch (e) {
      if (!REOPEN.has(e?.name)) throw e;
      if (dbPromise === p) {
        dbPromise = undefined;
        p.then((db) => db.close(), () => {});
      }
      return transact(await open(), storeName, mode, fn);
    }
  }
  run.reopen = () => (dbPromise = undefined); // (the next call opens it afresh)
  return run;
}

function transact(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const result = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(result.result ?? result);
    // A failed request reaches onerror before the transaction has its error:
    // take the request's, so callers (and run's retry) see what went wrong.
    tx.onerror = (e) => reject(tx.error ?? e.target.error);
    tx.onabort = () => reject(tx.error);
  });
}

// A connection closed without a close event ("The database connection is
// closing", iPhone Safari) throws InvalidStateError, and one whose storage
// process Safari has restarted fails with UnknownError ("An internal error was
// encountered in the Indexed Database server"): reopen and try once more.
const REOPEN = new Set(["InvalidStateError", "UnknownError"]);

const run = database(DB_NAME, STORE, migrateLegacy);
const runProgress = database(PROGRESS_NAME, "progress");
// (a storage process the phone has closed can leave a call unanswered for good)
class NoAnswer extends Error {}
const inTime = (p, secs) =>
  Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new NoAnswer("storage didn't answer")), secs * 1000))]).catch((e) => {
    runProgress.reopen();
    throw e;
  });

// An unfinished scan's record has a key, new each time it is written whole;
// its progress is the one with the same key (any other was overtaken by it).
// The key is kept as the record's pending, for which callers see true: a
// version of Partsong from before this writes true there when it takes a scan
// up, so what it reads isn't overridden by progress from before it.
const keyOf = (entry) => (typeof entry?.pending === "string" ? entry.pending : null);
// The key each has, as this page last wrote or opened it:
const keys = new Map();
const withProgress = (entry, progress) => {
  if (!keyOf(entry) || progress?.key !== keyOf(entry)) return entry;
  const { id: _id, key: _key, ...soFar } = progress;
  return { ...entry, ...soFar };
};
// (These fail when it can't be read, which isn't the same as none.)
const progressOf = async (id) => (await inTime(runProgress("readonly", (store) => ({ req: store.get(id) })), 5)).req.result;
const allProgress = async () => new Map((await inTime(runProgress("readonly", (store) => store.getAll()), 5)).map((p) => [p.id, p]));
const dropProgress = (id) => inTime(runProgress("readwrite", (store) => store.delete(id)), 5).catch(() => {});
// A new key, if progress can be kept apart here: without one the whole scan is
// saved each time, and a scan can always be opened again.
const newKey = () => inTime(runProgress("readonly", (store) => store.count()), 5).then(() => crypto.randomUUID(), () => null);
// The record has been written whole, under this key: for another tab reading
// the same scan to see (progress, below), and in the place of what was folded in.
const written = (id, key) => {
  keys.set(id, key);
  return inTime(
    runProgress("readwrite", (store) => {
      const req = store.get(id);
      req.onsuccess = () => req.result?.key !== key && store.put({ id, key });
      return {};
    }),
    5,
  ).catch(() => {});
};

async function migrateLegacy(db) {
  let legacy;
  try {
    legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
  } catch {
    return db;
  }
  if (!Array.isArray(legacy)) return db;
  await transact(db, STORE, "readwrite", (store) => {
    for (const entry of legacy) store.put({ images: [], ...entry });
    return {};
  });
  localStorage.removeItem(LEGACY_KEY);
  return db;
}

async function toStored(entry) {
  if (!entry.images?.some((b) => b instanceof Blob)) return entry;
  const images = await Promise.all(
    entry.images.map(async (b) => (b instanceof Blob ? { type: b.type, bytes: await b.arrayBuffer() } : b)),
  );
  return { ...entry, images };
}

function fromStored(entry) {
  const key = keyOf(entry);
  if (key) {
    keys.set(entry.id, key);
    entry = { ...entry, pending: true };
  } else keys.delete(entry.id);
  if (!entry.images?.length) return entry;
  return { ...entry, images: entry.images.map((b) => (b instanceof Blob || !b?.bytes ? b : new Blob([b.bytes], { type: b.type }))) };
}

export async function all() {
  const progress = await allProgress();
  return (await run("readonly", (store) => store.getAll())).filter(Boolean).map((e) => fromStored(withProgress(e, progress.get(e.id))));
}

// The library as a list: what a row shows, not the scores themselves. Walks
// the store one score at a time, so the whole library's photos are never in
// memory together (all() gives every score with every photo: hundreds of MB
// for a library of photographed scores, more than an iPhone allows a page).
// thumbs: also each score's first photo, for its row.
export async function list(thumbs = false) {
  const unfinished = []; // [the row's place, the record without its photos]
  const row = (e, thumb) => ({
    id: e.id,
    title: e.title,
    created: e.created,
    pending: keyOf(e) ? true : e.pending,
    stopped: e.stopped,
    resumes: e.resumes,
    locked: e.locked,
    sample: e.sample,
    readSeconds: e.readSeconds,
    nPages: e.pages?.length ?? 0,
    nDone: e.pages?.filter(Boolean).length ?? 0,
    nMarked: Object.keys(e.manual ?? {}).length,
    thumb,
  });
  const rows = await run("readonly", (store) => {
    const out = [];
    unfinished.length = 0;
    const req = store.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const e = c.value;
      // A score can come back empty (seen on Windows, Chrome: "Cannot read
      // properties of null"; it gives null when a large record's file has gone
      // from the disk). Left out, and counted in .empty, so the rest still show.
      if (!e) {
        out.empty = (out.empty ?? 0) + 1;
        return c.continue();
      }
      const first = thumbs ? e.images?.[0] : null;
      if (keyOf(e)) unfinished.push([out.length, { ...e, images: null }]);
      out.push(row(e, first ? (first instanceof Blob || !first.bytes ? first : new Blob([first.bytes], { type: first.type })) : null));
      c.continue();
    };
    return { result: out };
  });
  if (unfinished.length) {
    // (can't be read: the rows as their records are; get() says so when one is opened)
    const progress = await allProgress().catch(() => new Map());
    for (const [i, e] of unfinished) rows[i] = row(withProgress(e, progress.get(e.id)), rows[i].thumb);
  }
  return rows;
}

// One score, without loading the rest of the library (each score's photos
// come out of storage as bytes: a whole library can be hundreds of MB).
export async function get(id) {
  const { req } = await run("readonly", (store) => ({ req: store.get(id) }));
  if (!req.result) return undefined;
  // (progress that can't be read fails this, sooner than give a scan without its music, to be saved so)
  return fromStored(keyOf(req.result) ? withProgress(req.result, await progressOf(id)) : req.result);
}

export async function put(entry) {
  navigator.storage?.persist?.();
  const stored = await toStored(entry);
  const key = entry.pending ? await newKey() : null;
  const r = await run("readwrite", (store) => store.put(key ? { ...stored, pending: key } : stored));
  if (key) await written(entry.id, key);
  else if (keys.delete(entry.id)) dropProgress(entry.id);
  return r;
}

// Changes to a score, written with the whole of it. An unfinished scan's
// progress goes in with them, and what comes after is kept by a new key.
// still: for a scan being read, whether this is still to be written (asked as
// it is: a save given up as too slow mustn't land on a newer one). Such a save
// is only for a scan still unfinished: another tab may have read it all since,
// and a part-read scan mustn't go over the score.
// Without still, a score that isn't stored (its own save failed, or another tab
// deleted it) is an error: the change is kept nowhere.
export async function update(id, changes, still = null) {
  // (no record, its first save having failed: the photos aren't read for nothing)
  if (still && !(await run("readonly", (store) => store.count(id)))) return;
  const stored = await toStored(changes);
  const looked = keys.has(id);
  const progress = looked ? await progressOf(id) : null;
  const next = looked ? crypto.randomUUID() : still ? await newKey() : null;
  let key = null; // an unfinished scan's, as found
  let pending = false; // it still is one
  let missing = false;
  const r = await run("readwrite", (store) => {
    const req = store.get(id);
    req.onsuccess = () => {
      missing = !req.result;
      if (missing || (still && !(req.result.pending && still()))) return;
      key = keyOf(req.result);
      if (key && !looked) return; // (one this page hasn't opened: again, with its progress)
      const entry = { ...withProgress(req.result, progress), ...stored };
      pending = !!entry.pending;
      store.put(pending ? { ...entry, pending: next ?? true } : entry);
    };
    return {};
  });
  if (missing && !still) throw new DOMException("the score isn't stored", "NotFoundError");
  if (key && !looked) {
    keys.set(id, key);
    return update(id, changes, still);
  }
  if (pending && next) await written(id, next);
  return r;
}

// How far an unfinished scan has got, without writing its photos again: for
// what changes with each page read. False if it can't be kept so (the record
// has been written since by another tab, or progress can't be kept apart
// here): then the whole scan is to be saved, its photos with its music (update).
export async function progress(id, changes) {
  const key = keys.get(id);
  if (!key) return false;
  let kept = true;
  try {
    await inTime(
      runProgress("readwrite", (store) => {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result && req.result.key !== key) kept = false;
          else store.put({ ...req.result, ...changes, id, key });
        };
        return {};
      }),
      10,
    );
  } catch (e) {
    // (storage that doesn't answer, or has just been restarted, isn't to be given every photo to write)
    if (e instanceof NoAnswer || REOPEN.has(e?.name)) throw e;
    return false;
  }
  return kept;
}

// After a call storage never answered: the next one opens it afresh.
export const reopen = () => void run.reopen();

export async function remove(id) {
  const r = await run("readwrite", (store) => store.delete(id));
  keys.delete(id);
  dropProgress(id);
  return r;
}
