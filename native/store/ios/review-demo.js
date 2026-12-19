// App Review's screen recording (Guideline 2.1, Dec 2026): run in the iPhone app's
// page by the app itself (PARTSONG_DRIVE=Documents/review-demo.js), paced to be
// watched. The sample is read, played, a part chosen, slowed, looped and mixed;
// it's shared as a link, that link is opened as a received score and reported
// (Report it, which sends a real report), and Report a problem and Scan music are
// shown. Writes "demo: ..." lines to the app's log; "demo: done" at the end.
//
// How it was made (phone unlocked on its Home Screen, Do Not Disturb, Auto-Lock off):
//   swiftc -O record-iphone.swift -o /tmp/rec          (asks once for the camera: the phone's screen)
//   xcrun devicectl device copy to --device <id> --domain-type appDataContainer \
//     --domain-identifier app.partsong.ios --source review-demo.js --destination Documents/review-demo.js
//   /tmp/rec demo.mov 420 &                             (stops early when a file STOP appears beside demo.mov)
//   xcrun devicectl device process launch --device <id> --terminate-existing \
//     --environment-variables '{"PARTSONG_DRIVE":"Documents/review-demo.js"}' app.partsong.ios
// then, once the log says "demo: done", touch STOP and trim the idle end.
(async () => {
  const note = (line) => window.__TAURI__.core.invoke("note", { line: String(line) });
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = (e) => e && e.offsetParent !== null;
  const waitFor = async (fn, ms, label) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { const v = fn(); if (v) return v; } catch {} await sleep(250); }
    throw new Error(`timeout waiting for ${label}`);
  };
  const set = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event("input", { bubbles: true })); $(id).dispatchEvent(new Event("change", { bubbles: true })); };
  const close = async () => { if (!$("panel").hidden) $("panel-close").click(); await sleep(1200); };
  const play = async (ms) => { $("play").click(); await sleep(ms); if ($("play").classList.contains("playing")) $("play").click(); await sleep(1000); };
  window.addEventListener("error", (e) => note(`PAGE ERROR ${e.message} at ${(e.filename || "").split("/").pop()}:${e.lineno}`));
  // Sharing: the link the share sheet would get (a script's tap can't open the sheet).
  let shared = null;
  navigator.canShare = () => true;
  navigator.share = async (data) => { shared = data; };
  // "Are you allowed to share this music?": yes, after a moment to read it.
  new MutationObserver(() => { if (!$("rights").hidden) setTimeout(() => $("rights-yes").click(), 2500); }).observe($("rights"), { attributes: true });
  try {
    await sleep(3500);
    await note(`demo: version "${$("header-version").textContent}", scores on the device ${document.querySelectorAll("#library li").length}`);
    [...document.querySelectorAll(".try-sample")].find(seen).click();
    await waitFor(() => seen($("recognise")) && !$("recognise").disabled, 30000, "Read music");
    await sleep(2500);
    $("recognise").click();
    const t0 = Date.now();
    await waitFor(() => {
      if (!$("systems-check").hidden && !$("check-done").hidden) $("check-done").click();
      return !$("practice").hidden;
    }, 300000, "the practice screen");
    await note(`demo: read in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await sleep(2500);
    await close();
    await play(7000);

    $("chip-part").click(); await sleep(2500);
    const lines = [...document.querySelectorAll("#lines li")];
    await note(`demo: parts "${lines.map((li) => li.querySelector(".pick span").textContent).join(" | ")}"`);
    lines[2].querySelector('input[type="radio"]').click(); await sleep(2500);
    await close();
    await play(6000);

    $("chip-tempo").click(); await sleep(1500);
    for (let i = 0; i < 4; i++) { $("tempo-down").click(); await sleep(500); }
    await sleep(1500);
    await close();

    $("chip-loop").click(); await sleep(1500);
    set("from-bar", 5); await sleep(800);
    set("to-bar", 8); await sleep(800);
    $("loop").click(); await sleep(1800);
    await close();
    await play(9000);

    $("chip-mix").click(); await sleep(1500);
    set("others", 10); await sleep(2000);
    await close();

    $("chip-share").click(); await sleep(2500);
    $("share-score").click();
    await waitFor(() => shared, 90000, "the share link");
    await sleep(2500);
    const link = shared.text.slice(shared.text.indexOf("https://"));
    await note(`demo: shared "${$("panel-share-status").textContent}", link ${link.includes("#s=") ? "made" : "MISSING"}`);
    await close();

    // Opened as someone it was sent to would: the link's #s=…
    location.hash = link.slice(link.indexOf("#"));
    await waitFor(() => seen($("import-yes")), 60000, "the offer to add it");
    await sleep(3000);
    $("import-yes").click();
    await waitFor(() => seen($("received-note")) || seen($("received-note-pane")), 30000, "the received score's Report it");
    await sleep(3500);
    (seen($("received-report")) ? $("received-report") : $("received-report-pane")).click();
    await sleep(4500);
    await note(`demo: reported "${document.querySelector(".toast")?.textContent ?? ""}"`);

    history.back(); await sleep(1500);
    if (!seen(document.querySelector(".report-open"))) { $("new-scan").click(); history.back(); await sleep(1500); }
    [...document.querySelectorAll(".report-open")].find(seen).click(); await sleep(4500);
    $("report-close").click(); await sleep(1500);

    $("new-scan").click(); await sleep(4000);
    history.back(); await sleep(2500);
    await note("demo: done");
  } catch (e) {
    await note(`DEMO FAILED ${e.message}`);
  }
})();
