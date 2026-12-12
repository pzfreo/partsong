// Copy all your scores: every read score, sent to another device (a link and
// a code for it) or saved as one file; opened there, scores already here are left and
// the rest are added; past what a link carries, only the file.
// Needs the relay running locally: in relay/,
//   npx wrangler dev --port 8787 --var "ORIGINS:http://localhost:8765"
// then run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const idb = (mode, fn) => new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", mode); const out = fn(tx.objectStore("scores")); tx.oncomplete = () => res(out?.result ?? out); }; });
const all = () => idb("readonly", (st) => st.getAll());
const pages = await Promise.all([0, 1].map((i) => fetch(`/testdata/huron_${i}.musicxml`).then((r) => r.text())));
const images = await Promise.all([0, 1].map((i) => fetch(`/testdata/huron_${i}.png`).then((r) => r.blob())));
// Two read scores (one with settings, one without photos) and one still being read.
await idb("readwrite", (s) => s.put({ id: "bk-1", title: "Backup one", created: 5, pages, images, manual: { 1: 2 }, octave: -1, tempo: 80 }));
await idb("readwrite", (s) => s.put({ id: "bk-2", title: "Backup two", created: 6, pages: [pages[0]], images: [] }));
await idb("readwrite", (s) => s.put({ id: "bk-3", title: "Unread", created: 7, pending: true, pages: [null], images: [images[0]] }));
localStorage.setItem("partsong.relay", "http://localhost:8787");
const r = {};
const share = await import("/share.js");
const home = async () => { $("new-scan").click(); history.back(); await sleep(500); };
await home();

// 1. The card: what it will carry.
r.offered = !$("backup-row").hidden;
$("backup-open").click();
await waitFor(() => !$("backup").hidden, 5000, "card");
r.what = $("backup-what").textContent;

// 2. Save a backup file (a computer: downloaded).
Object.defineProperty(navigator, "userAgentData", { value: { mobile: false }, configurable: true });
let saved = null;
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (this.download) saved = { name: this.download, href: this.href }; else click.call(this); };
$("backup-file").click();
await waitFor(() => saved, 60000, "backup file");
const file = new File([await (await fetch(saved.href)).blob()], saved.name, { type: "application/pdf" });
HTMLAnchorElement.prototype.click = click;
const text = new TextDecoder("latin1").decode(await file.arrayBuffer());
const back = await share.readScoreFile(file);
const first = await back.backup[0]();
r.file = {
  name: saved.name.replace(/\d{4}-\d\d-\d\d/, "DATE"),
  says: await waitFor(() => $("backup-file-status").textContent, 5000, "status").then((t) => t.replace(/\d{4}-\d\d-\d\d/, "DATE")),
  isPdf: text.startsWith("%PDF-") && text.trimEnd().endsWith("%%EOF"),
  scores: back.backup.length,
  // (A Partsong from before backups looks for this: it must not find one score in here.)
  hidesScores: !text.includes("/PartsongScore"),
  first: { id: first.id, title: first.title, pages: first.pages.length, images: first.images.length, manual: first.manual, octave: first.octave, tempo: first.tempo },
};

// 3. Make a link and a code: shown to copy, with a counter while it uploads;
// a phone can also send the link by the share sheet.
let shared = null;
Object.defineProperty(navigator, "userAgentData", { value: { mobile: true }, configurable: true });
navigator.canShare = () => true;
navigator.share = async (data) => { shared = data; };
const counted = [];
new MutationObserver(() => { const t = $("backup-status").textContent; if (t && counted.at(-1) !== t) counted.push(`${t} ${$("backup-progress").hidden ? "" : $("backup-progress").value}`); }).observe($("backup-status"), { childList: true, characterData: true, subtree: true });
$("backup-link").click();
await waitFor(() => !$("backup-made").hidden, 90000, "link made");
const link = $("backup-url").value;
let copied = null;
navigator.clipboard.writeText = async (t) => { copied = t; };
$("backup-code-copy").click(); await sleep(200);
const code = copied;
$("backup-url-send").click(); await sleep(300);
r.link = { counted, isLink: /^http:\/\/localhost:8765\/#s=[\w-]{22}\.[\w-]{43}$/.test(link), codeIsItsEnd: link.endsWith("#s=" + code) && /^[\w-]{22}\.[\w-]{43}$/.test(code), said: $("backup-copied").textContent, sent: shared?.text?.replace(/#s=\S+/, "#s=…"), files: shared?.files?.length ?? 0, barGone: $("backup-progress").hidden };
$("backup-close").click(); await sleep(300);
r.closed = $("backup").hidden;

// 4. The link opened where one of the scores already is: that one is left, the other added.
const frame = (src) => { const f = document.createElement("iframe"); f.src = src; document.body.append(f); return f; };
const offerIn = (f, label) => waitFor(() => !f.contentDocument.getElementById("import-offer").hidden && f.contentDocument.getElementById("import-question").textContent, 20000, label);
await idb("readwrite", (s) => s.delete("bk-1"));
await idb("readwrite", (s) => s.put({ id: "bk-2", title: "Backup two, renamed here", created: 6, pages: [pages[0]], images: [] }));
let f = frame(link);
r.linkOffer = await offerIn(f, "backup offer");
f.contentDocument.getElementById("import-yes").click();
r.linkAdded = await waitFor(() => /^Added/.test(f.contentDocument.getElementById("library-status").textContent) && f.contentDocument.getElementById("library-status").textContent, 30000, "added");
let lib = await all();
const one = lib.find((e) => e.id === "bk-1");
r.afterLink = { scores: lib.length, one: one && { title: one.title, pages: one.pages.length, images: one.images.length, manual: one.manual, octave: one.octave, tempo: one.tempo, sentToYou: !!one.receivedLink }, twoKept: lib.find((e) => e.id === "bk-2").title };
f.remove();

// 5. The file, through Open PDF, with nothing here: both added (and the unread one was never in it).
for (const id of ["bk-1", "bk-2", "bk-3"]) await idb("readwrite", (s) => s.delete(id));
await home();
const open = () => { const dt = new DataTransfer(); dt.items.add(file); $("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change", { bubbles: true })); };
open();
r.fileOffer = await waitFor(() => !$("import-offer").hidden && $("import-question").textContent, 20000, "file offer");
$("import-yes").click();
r.fileAdded = await waitFor(() => /^Added/.test($("library-status").textContent) && $("library-status").textContent, 30000, "file added");
lib = await all();
r.afterFile = { titles: lib.map((e) => e.title).sort(), rows: document.querySelectorAll("#library li").length, stillHome: !$("home").hidden };
// Opened again: nothing is added twice.
await sleep(500);
$("library-status").textContent = "";
open();
await waitFor(() => !$("import-offer").hidden, 20000, "second offer");
$("import-yes").click();
r.fileAgain = await waitFor(() => /^Added/.test($("library-status").textContent) && $("library-status").textContent, 30000, "file again");

// 6. Too big for a link (the limit made 20 MB here; photos of noise): it says
// so before anything is uploaded and names the file, which still saves and opens.
const noise = async () => { const c = new OffscreenCanvas(3200, 3200); const x = c.getContext("2d"); const d = x.createImageData(3200, 3200); for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536)); x.putImageData(d, 0, 0); return c.convertToBlob({ type: "image/jpeg", quality: 0.95 }); };
const big = [];
for (let i = 0; i < 4; i++) big.push(await noise());
await idb("readwrite", (s) => s.put({ id: "bk-big", title: "Big", created: 8, pages: big.map(() => pages[0]), images: big }));
localStorage.setItem("partsong.backupMax", "20000000");
await home();
let puts = 0, failOn = 0;
// (A score keeps the link it was last sent by and isn't uploaded again: forgotten here, for the steps that count uploads.)
const forget = async () => { for (const e of await all()) if (e.shareLink) { delete e.shareLink; await idb("readwrite", (s) => s.put(e)); } };
await forget();
const realFetch = window.fetch;
window.fetch = (u, o) => { if (o?.method === "PUT" && ++puts === failOn) return Promise.reject(new TypeError("Failed to fetch")); return realFetch(u, o); };
shared = null;
$("backup-open").click(); await sleep(300);
r.hintSaysLimit = $("backup-max").textContent;
$("backup-link").click();
r.tooBig = { says: await waitFor(() => /too big/.test($("backup-status").textContent) && $("backup-status").textContent, 180000, "too big").then((t) => t.replace(/\(\d+ MB;/, "(N MB;")), nothingUploaded: puts === 0, nothingShared: !shared };
let bigFile = null;
navigator.share = async (data) => { bigFile = data.files?.[0]; shared = data; };
$("backup-file").click();
await waitFor(() => bigFile, 180000, "big file");
const bigBack = await share.readScoreFile(bigFile);
const bigScore = await bigBack.backup.at(-1)();
r.bigFile = { over20: bigFile.size > 20e6, scores: bigBack.backup.length, last: { title: bigScore.title, pages: bigScore.pages.length, images: bigScore.images.length }, mb: Math.round(bigFile.size / 1e6) };
$("backup-close").click(); await sleep(300);

// 7. Within the limit (200 MB again): each score is its own upload, then the
// list of them. The second upload fails once: a second tap carries on from it.
localStorage.removeItem("partsong.backupMax");
shared = null; puts = 0; failOn = 2;
$("backup-open").click(); await sleep(300);
$("backup-link").click();
r.failed = await waitFor(() => /^Couldn't/.test($("backup-status").textContent) && $("backup-status").textContent, 180000, "failed upload");
const putsAtFailure = puts;
$("backup-link").click();
await waitFor(() => !$("backup-made").hidden, 180000, "link after carrying on");
r.carriedOn = { putsAtFailure, putsInAll: puts, isLink: /#s=/.test($("backup-url").value) };
// 7b. The phone stops the upload because Partsong went to the background: no
// failure is shown, and it carries on by itself once Partsong is on screen again.
$("backup-close").click(); await sleep(300);
const seen = (state) => { Object.defineProperty(document, "visibilityState", { value: state, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); };
await forget();
puts = 0; failOn = 2;
const failingFetch = window.fetch;
window.fetch = (u, o) => { if (o?.method === "PUT" && puts + 1 === failOn) seen("hidden"); return failingFetch(u, o); };
$("backup-open").click(); await sleep(300);
$("backup-link").click();
await waitFor(() => puts >= 2, 180000, "upload stopped while away");
await sleep(1500);
const whileAway = { says: $("backup-status").textContent, puts, made: !$("backup-made").hidden };
seen("visible");
await waitFor(() => !$("backup-made").hidden, 180000, "link after coming back");
r.away = { whileAway, putsInAll: puts, isLink: /#s=/.test($("backup-url").value) };
delete document.visibilityState;
// 7c. Again, nothing changed: each score's own link is kept with it, so only
// the list is uploaded, and the link kept with a score is one Share would reuse
// (it matches the score as it is now).
$("backup-close").click(); await sleep(300);
puts = 0; failOn = 0;
$("backup-open").click(); await sleep(300);
$("backup-link").click();
await waitFor(() => !$("backup-made").hidden, 180000, "link, nothing new to upload");
const { entryFromRelay, shareKey } = await import("/share.js");
const again = await entryFromRelay("s=" + $("backup-code").value);
const oneNow = await (await import("/db.js")).get("bk-1"); // (as the app reads it)
// A list as v483 made them (each score's id alone, under the list's key) still opens.
const oldKey = crypto.getRandomValues(new Uint8Array(32));
const sealOld = async (blob) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const k = await crypto.subtle.importKey("raw", oldKey, "AES-GCM", false, ["encrypt"]); return new Blob(["PSR1", iv, await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, await blob.arrayBuffer())]); };
const id22 = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const relay = localStorage.getItem("partsong.relay");
const oldScore = id22(), oldList = id22();
await realFetch(`${relay}/s/${oldScore}`, { method: "PUT", body: await sealOld(await share.scoreFile(oneNow)) });
await realFetch(`${relay}/s/${oldList}`, { method: "PUT", body: await sealOld(new Blob([JSON.stringify({ format: "partsong-backup-links", scores: [oldScore] })])) });
const old = await entryFromRelay(`s=${oldList}.${btoa(String.fromCharCode(...oldKey)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`);
r.oldList = { scores: old.backup.length, title: (await old.backup[0]()).title };
r.reused = { puts, scores: again.backup.length, firstTitle: (await again.backup[0]()).title, keptForShare: oneNow.shareLink?.key === (await shareKey(oneNow)) && /#s=[\w-]{22}\.[\w-]{43}$/.test(oneNow.shareLink.link) };
window.fetch = realFetch;
const bigLink = $("backup-url").value;
const bigCode = $("backup-code").value;
$("backup-close").click(); await sleep(300);
await idb("readwrite", (s) => s.delete("bk-big"));
// The connection lost while the scores are fetched: said as such (not as scores
// that can't be opened), and opening the link again adds them.
f = frame(bigLink);
await offerIn(f, "offer, connection to fail");
const frameFetch = f.contentWindow.fetch;
f.contentWindow.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
f.contentDocument.getElementById("import-yes").click();
r.missed = await waitFor(() => /^Added/.test(f.contentDocument.getElementById("library-status").textContent) && f.contentDocument.getElementById("library-status").textContent, 60000, "missed");
f.remove();
// From another device: the code pasted into the card (something else first: said, nothing fetched).
await home();
$("backup-open").click(); await sleep(300);
$("backup-paste").value = "see you at rehearsal";
$("backup-paste-form").requestSubmit();
r.notACode = $("backup-paste-status").textContent;
$("backup-paste").value = bigCode;
$("backup-paste-form").requestSubmit();
await waitFor(() => !$("import-offer").hidden, 20000, "offer from the code");
r.cardClosedForOffer = $("backup").hidden;
$("library-status").textContent = "";
$("import-yes").click();
r.bigLinkAdded = await waitFor(() => /^Added/.test($("library-status").textContent) && $("library-status").textContent, 60000, "big added");
r.bigBack = (await all()).find((e) => e.id === "bk-big")?.images.length;

// 8. Closed while the file is being made: the work stops, nothing is shared
// after the card has gone, and the card opens afresh.
shared = null;
$("backup-open").click(); await sleep(300);
$("backup-file").click(); await sleep(100);
const wasBusy = $("backup-file").disabled;
$("backup-close").click(); await sleep(6000);
$("backup-open").click(); await sleep(300);
r.closedMeanwhile = { wasBusy, nothingShared: !shared, says: $("backup-file-status").textContent, buttonsReady: !$("backup-link").disabled && !$("backup-file").disabled };
$("backup-close").click(); await sleep(300);

// 9. A backup holding something Partsong hasn't read (made some other way): that one is refused, the rest added.
const crafted = await share.backupFile([() => ({ id: "cr-1", title: "Crafted, not music", created: 9, pages: [pages[0]], images: [images[0], images[1]] }), () => ({ id: "cr-2", title: "Crafted, read", created: 9, pages: [pages[0]], images: [] })]);
await home();
{ const dt = new DataTransfer(); dt.items.add(crafted); $("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change", { bubbles: true })); }
await waitFor(() => !$("import-offer").hidden, 20000, "crafted offer");
$("library-status").textContent = "";
$("import-yes").click();
r.crafted = await waitFor(() => /^Added/.test($("library-status").textContent) && $("library-status").textContent, 30000, "crafted added");
r.craftedKept = (await all()).some((e) => e.id === "cr-1");
localStorage.removeItem("partsong.relay");

r.ok = r.offered && r.file.isPdf && r.file.scores === 2 && r.file.hidesScores && r.file.first.images === 2 && r.file.first.tempo === 80 && r.link.isLink && r.link.codeIsItsEnd && r.link.said === "Sent." && r.link.files === 0 && r.link.barGone && r.link.counted.some((c) => /^Uploading score 2 of 2… 0\.75/.test(c)) && /isn't a Partsong link or code/.test(r.notACode) && r.cardClosedForOffer &&
  r.linkAdded === "Added 1 score. 1 was already here." && r.afterLink.scores === 3 && r.afterLink.one.images === 2 && r.afterLink.one.octave === -1 && !r.afterLink.one.sentToYou && r.afterLink.twoKept === "Backup two, renamed here" &&
  r.fileAdded === "Added 2 scores." && r.afterFile.titles.join() === "Backup one,Backup two" && r.afterFile.stillHome && r.fileAgain === "Added 0 scores. 2 were already here." &&
  r.hintSaysLimit === "20" && r.tooBig.nothingUploaded && r.tooBig.nothingShared && r.bigFile.over20 && r.bigFile.scores === 3 && r.bigFile.last.images === 4 &&
  !/^Couldn't/.test(r.away.whileAway.says) && r.away.whileAway.puts === 2 && !r.away.whileAway.made && r.away.putsInAll === 5 && r.away.isLink &&
  r.oldList.scores === 1 && r.oldList.title === "Backup one" && r.reused.puts === 1 && r.reused.scores === 3 && !!r.reused.firstTitle && r.reused.keptForShare &&
  r.carriedOn.putsAtFailure === 2 && r.carriedOn.putsInAll === 5 && r.carriedOn.isLink && r.bigLinkAdded === "Added 1 score. 2 were already here." && r.bigBack === 4 &&
  r.missed === "Added 0 scores. 3 didn't arrive: open the backup again to add them." &&
  r.closedMeanwhile.wasBusy && r.closedMeanwhile.nothingShared && r.closedMeanwhile.says === "" && r.closedMeanwhile.buttonsReady &&
  r.crafted === "Added 1 score. 1 couldn't be opened." && !r.craftedKept;
window.result = r;
