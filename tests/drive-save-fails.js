// A change to a saved score that can't be stored (the device's storage full):
// the singer is told, and one record goes to the problem log, with what was
// being saved and never the score. A change that's stored says nothing. The same
// for a score that isn't stored at all (its own save failed).
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label); };
const db = await import("/db.js");
localStorage.setItem("partsong.relay", "http://relay.test");
const sent = [];
const realFetch = window.fetch;
window.fetch = async (url, init) => (String(url).startsWith("http://relay.test") ? (sent.push(JSON.parse(init.body)), new Response(null, { status: 204 })) : realFetch(url, init));
await sleep(500);
const f = new File([await (await fetch("/scores/if-ye-love-me.partsong.pdf")).blob()], "a.partsong.pdf", { type: "application/pdf" });
const dt = new DataTransfer(); dt.items.add(f); $("open-xml").files = dt.files; $("open-xml").dispatchEvent(new Event("change", { bubbles: true }));
await waitFor(() => !$("practice").hidden, 30000, "opened");
await sleep(1500);
const tempo = async (n) => { $("toast").hidden = true; $("tempo").value = n; $("tempo").dispatchEvent(new Event("change")); await sleep(500); return { said: $("toast").hidden ? "" : $("toast").textContent, kept: (await db.all())[0].tempo }; };
const r = { stored: await tempo(90) };
// (As a browser does it when there's no room: the transaction ends with this error.)
const put = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function (...a) {
  const tx = this.transaction, req = put.apply(this, a);
  Object.defineProperty(tx, "error", { value: new DOMException("The quota has been exceeded.", "QuotaExceededError") });
  tx.abort();
  return req;
};
r.full = await tempo(70);
r.again = await tempo(71);
IDBObjectStore.prototype.put = put;
r.after = await tempo(75);
const [{ id }] = await db.all();
await db.remove(id);
$("tempo").value = 80; $("toast").hidden = true; $("tempo").dispatchEvent(new Event("change")); await sleep(500);
r.gone = $("toast").hidden ? "" : $("toast").textContent;
r.sent = sent.map((x) => ({ kind: x.kind, message: x.message, detail: x.detail }));
r.ok = r.stored.kept === 90 && !r.stored.said && r.full.kept === 90 && /^Couldn't save that change: this device's storage is full\. It will be lost/.test(r.full.said) && !!r.again.said &&
  r.after.kept === 75 && !r.after.said && /^Couldn't save that change\. It will be lost/.test(r.gone) && r.sent.length === 2 && r.sent[1].message === "save failed: NotFoundError" && r.sent[0].kind === "error" && r.sent[0].message === "save failed: QuotaExceededError" && /tempo/.test(JSON.stringify(r.sent[0].detail)) && !/If ye love me/i.test(JSON.stringify(sent));
window.result = r;
