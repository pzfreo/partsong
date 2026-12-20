// A singer's scan (testdata/es-ist-ein-ros-praetorius.jpg, reported 20 Dec 2026:
// "in bar 5 and 10 there are notes ignored in alto"). The edition is barred between
// the staves only, a voice's note carrying on over the barline; the reader once
// timed bar 5 as 7 beats of 2/2 with the alto silent for a beat in the middle, and
// bar 10's alto silent before its last note. homr-rs closes such silences in a bar
// read too long for its time signature (music_xml/passes.rs close_overlong_gaps).
// Run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const r = {};
try {
  await waitFor(() => $("header-version").textContent, 20000, "the app starting");
  document.querySelector("#home .actions button").click(); // Scan music
  const jpg = await (await fetch("/testdata/es-ist-ein-ros-praetorius.jpg")).blob();
  const dt = new DataTransfer();
  dt.items.add(new File([jpg], "rose.jpg", { type: "image/jpeg" }));
  $("camera").files = dt.files;
  $("camera").dispatchEvent(new Event("change"));
  await waitFor(() => !$("recognise").disabled, 30000, "photo added");
  $("recognise").click();
  await waitFor(() => !$("practice").hidden, 900000, "read");
  await sleep(1000);
  const entry = (await (await import("/db.js")).all()).find((e) => e.pages?.length);
  const xml = new DOMParser().parseFromString(entry.pages[0], "application/xml");
  // The top staff's second voice (the alto): any silence between two of its notes, bar by bar.
  const part = xml.querySelector("part");
  for (const n of ["5", "10"]) {
    const m = part.querySelector(`measure[number="${n}"]`);
    let pos = 0, prev = 0, end = null;
    const gaps = [];
    let notes = 0;
    for (const e of m.children) {
      const d = Number(e.querySelector(":scope > duration")?.textContent ?? 0);
      if (e.tagName === "backup") pos -= d;
      else if (e.tagName === "forward") pos += d;
      else if (e.tagName === "note") {
        if (e.querySelector(":scope > chord")) { pos -= prev; }
        const voice = e.querySelector(":scope > voice")?.textContent;
        if (voice === "2" && !e.querySelector(":scope > chord")) {
          if (end != null && pos > end) gaps.push(`${end}-${pos}`);
          notes++;
          end = pos + d;
        }
        pos += d; prev = d;
      }
    }
    r[`bar${n}`] = { altoSilences: gaps, altoNotes: notes };
  }
  // (and the alto's notes still there: three in bar 5, four in bar 10, as printed)
  r.ok = r.bar5.altoSilences.length === 0 && r.bar10.altoSilences.length === 0 && r.bar5.altoNotes >= 3 && r.bar10.altoNotes >= 4;
} catch (e) {
  r.error = String(e.stack || e);
}
window.result = r;
