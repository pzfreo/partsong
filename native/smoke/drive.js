// The iPhone app's check (smoke/ios.sh): run in the page by the app itself
// (PARTSONG_DRIVE), it reads the sample and tries the practice screen, writing
// what it finds to the app's log as "ux: ..." lines; "ux: done" is the pass.
(async () => {
  const note = (line) => window.__TAURI__.core.invoke("note", { line: String(line) });
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  window.addEventListener("error", (e) => note(`PAGE ERROR ${e.message} at ${(e.filename || "").split("/").pop()}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => note(`PAGE REJECTION ${e.reason?.message ?? e.reason}`));
  try {
    await sleep(2500);
    if (localStorage.getItem("skipgc") !== "t") throw new Error("this test run would be counted as a singer's (skipgc isn't set)");
    await note(`ux: version "${$("header-version").textContent}", native ${!!window.PartsongNativeReader}`);
    $("new-scan").click();
    await sleep(500);
    const dt = new DataTransfer();
    dt.items.add(new File([await (await fetch("samples/tallis-if-ye-love-me.pdf")).blob()], "tallis.pdf", { type: "application/pdf" }));
    $("gallery").files = dt.files;
    $("gallery").dispatchEvent(new Event("change"));
    await sleep(4000);
    const t0 = Date.now();
    $("recognise").click();
    let seen = "";
    for (;;) {
      const s = $("status").textContent.replace(/\n/g, " | ");
      if (/left/.test(s) && !seen) { seen = s; await note(`ux: status "${s}", read-away hidden ${$("read-away").hidden}, keep-open hint hidden ${$("read-hint").hidden}`); }
      if (!$("practice").hidden) break;
      if (!$("systems-check").hidden && !$("check-done").hidden) { await note(`ux: check heading "${document.querySelector(".check-step").textContent}", brackets ${document.querySelectorAll(".fix-bracket").length}, count "${$("check-systems").textContent}"`); $("check-done").click(); await sleep(1000); }
      if (Date.now() - t0 > 300000) throw new Error("timeout waiting for the practice screen");
      await sleep(400);
    }
    await note(`ux: read in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await sleep(800);
    if (!$("panel").hidden) $("panel-close").click();
    await sleep(500);
    await note(`ux: header title shown ${getComputedStyle(document.querySelector("header .title-row")).display}, chips "${[...document.querySelectorAll(".chip")].map((c) => c.textContent).join(" | ")}"`);
    $("chip-share").click(); await sleep(400);
    await note(`ux: share pane ${$("panel").dataset.pane}, shows "${[...$("panel").querySelectorAll("h2,button")].filter((e) => e.offsetParent).map((e) => e.textContent.trim().slice(0, 20)).join(" | ")}", dots ${getComputedStyle($("settings")).display}`);
    $("panel-close").click(); await sleep(400);
    $("chip-tempo").click(); await sleep(400);
    $("tempo-down").click(); await sleep(200);
    await note(`ux: tempo pane ${$("panel").dataset.pane}, chip "${$("chip-tempo").textContent}"`);
    $("panel-close").click(); await sleep(400);
    $("chip-part").click(); await sleep(300); $("start-markup").click(); await sleep(1000);
    await note(`ux: marking "${$("markup-count").textContent}", next hidden ${$("markup-next").hidden}`);
    $("markup-done").click(); await sleep(500);
    $("play").click(); await sleep(2500);
    await note(`ux: playing ${$("play").classList.contains("playing")}`);
    $("play").click();
    // (iPhone: what the system said to reading on out of sight, src/away.rs; and again once the read's 10 s are up)
    await note(`ux: away "${(await window.__TAURI__.core.invoke("away_said").catch((e) => [String(e)])).join(" | ")}"`);
    await sleep(11000);
    await note(`ux: away later "${(await window.__TAURI__.core.invoke("away_said").catch((e) => [String(e)])).join(" | ")}"`);
    await note("ux: done");
  } catch (e) {
    await note(`UX FAILED ${e.message}`);
  }
})();
