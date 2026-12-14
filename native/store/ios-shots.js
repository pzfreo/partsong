// The App Store's screenshots (store/ios-shots.sh): run in the page by the app
// itself (PARTSONG_DRIVE), it reads the sample and stops on each screen to be
// pictured, saying so in the app's log ("shot: <name>"); "shots: done" ends it.
(async () => {
  const note = (line) => window.__TAURI__.core.invoke("note", { line: String(line) });
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => { await sleep(900); await note(`shot: ${name}`); await sleep(3500); };
  try {
    await sleep(2500);
    $("new-scan").click();
    await sleep(500);
    const dt = new DataTransfer();
    dt.items.add(new File([await (await fetch("samples/tallis-if-ye-love-me.pdf")).blob()], "If ye love me.pdf", { type: "application/pdf" }));
    $("gallery").files = dt.files;
    $("gallery").dispatchEvent(new Event("change"));
    await sleep(4000);
    $("scan-name").value = "If ye love me";
    $("scan-name").dispatchEvent(new Event("input"));
    await shot("2-pages");
    const t0 = Date.now();
    $("recognise").click();
    for (;;) {
      if (!$("practice").hidden) break;
      if (!$("systems-check").hidden && !$("check-done").hidden) $("check-done").click();
      if (Date.now() - t0 > 300000) throw new Error("timeout waiting for the practice screen");
      await sleep(400);
    }
    await sleep(1200);
    await shot("4-part");
    if (!$("panel").hidden) $("panel-close").click();
    await sleep(600);
    await shot("3-score");
    $("chip-mix").click();
    await shot("5-mix");
    $("panel-close").click(); await sleep(400);
    $("chip-tempo").click();
    await shot("6-tempo");
    $("panel-close").click(); await sleep(400);
    history.back();
    await sleep(1200);
    scrollTo(0, 0);
    await shot("1-home");
    await note("shots: done");
  } catch (e) {
    await note(`SHOTS FAILED ${e.message}`);
  }
})();
