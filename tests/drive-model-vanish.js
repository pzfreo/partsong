// A device that seems to store the reader but keeps none of it (iPad v620,
// iPhone v561: "model piece missing", even just after a piece was stored
// again): each read downloads what's missing and uses it, so the read carries
// on. Run against http://127.0.0.1:8765/index.html?nostore=vanish (every
// write to the model cache "succeeds" and keeps nothing).
const events = []; window.goatcounter = { count: (e) => events.push(e.path) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const r = {};
try {
  await sleep(500);
  document.querySelector("#home .footer-sample .try-sample").click();
  await waitFor(() => document.querySelectorAll("#pages img").length === 3 && !$("recognise").disabled, 30000, "sample pages");
  $("recognise").click();
  await waitFor(() => !$("practice").hidden || /couldn|failed|missing/i.test($("status").textContent), 900000, "read");
  r.read = !$("practice").hidden;
  r.status = $("status").textContent.slice(0, 200);
  r.kept = (await (await caches.open("partscanner-models-v1")).keys()).length;
  r.events = events.filter((e) => /refetch|read-/.test(e));
  r.ok = r.read && r.kept === 0 && r.events.some((e) => e.startsWith("model-refetched"));
} catch (e) { r.error = String(e.message || e); r.status = $("status").textContent.slice(0, 200); }
window.result = r;
