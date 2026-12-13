// A read that works counts how the reader ran: "read-speed (device): GPU or
// CPU, cores or 1 core, seconds a page (banded)". One real read of one page.
// Run against http://localhost:8765/index.html (allow a few minutes).
const events = []; window.goatcounter = { count: (e) => events.push(e.path) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label + " | " + document.getElementById("status").textContent); };
const $ = (id) => document.getElementById(id);
const r = {};
try {
  $("new-scan").click();
  await waitFor(() => !$("scan").hidden, 10000, "scan");
  const dt = new DataTransfer();
  dt.items.add(new File([await (await fetch("/testdata/huron_0.png")).blob()], "huron_0.png", { type: "image/png" }));
  $("gallery").files = dt.files; $("gallery").dispatchEvent(new Event("change"));
  await waitFor(() => !$("recognise").disabled, 60000, "page added");
  $("recognise").click();
  await waitFor(() => !$("check-done").hidden || !$("practice").hidden, 600000, "systems found");
  if ($("practice").hidden) $("check-done").click();
  await waitFor(() => !$("practice").hidden, 900000, "read");
  await sleep(500);
  r.speed = events.filter((p) => p.startsWith("read-speed"));
  r.readOk = events.filter((p) => p.startsWith("read-ok")).length;
  r.ok = r.speed.length === 1 && /^read-speed \(\w+\): (GPU|GPU gave up|CPU), (cores|1 core), (0–9|10–19|20–39|40–79|80–159|160\+) s a page$/.test(r.speed[0]);
} catch (e) { r.error = String(e); }
window.result = r;
