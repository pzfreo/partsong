// Ways in that don't need a tapped link: a link or code pasted into Move all
// your scores (there with no scores here too), and a
// PDF handed over by the app (web/native-reader.js sends "partsong-open").
// Needs the relay running locally: in relay/,
//   npx wrangler dev --port 8787 --var "ORIGINS:http://localhost:8765"
// then run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
const $ = (id) => document.getElementById(id);
const pages = [await fetch("/testdata/huron_0.musicxml").then((r) => r.text())];
const images = [await fetch("/testdata/huron_0.png").then((r) => r.blob())];
localStorage.setItem("partsong.relay", "http://localhost:8787");
const share = await import("/share.js");
const r = {};
const made = await share.shareableScore({ id: "ol-1", title: "Pasted", created: 5, pages, images, tempo: 70 });

// 1. With no scores here: the card is still offered, to bring them in, without the sending half.
r.offeredWhenEmpty = !$("backup-row").hidden;
$("backup-open").click(); await sleep(300);
r.empty = { says: $("backup-what").textContent, noSending: $("backup-to").hidden && $("backup-keep").hidden };
// 2. The whole message pasted (a single shared score's link works too): found in it, and the score offered.
$("backup-paste").value = `Pasted: ${made.link.replace("localhost:8765", "partsong.app")} (from Anna)`;
$("backup-paste-form").requestSubmit();
r.offer = await waitFor(() => !$("import-offer").hidden && $("import-question").textContent, 20000, "offer");
r.cardClosed = $("backup").hidden;
$("import-no").click();

// 4. A PDF handed over by the app: opened as one chosen with Open PDF.
dispatchEvent(new CustomEvent("partsong-open", { detail: [made.file] }));
await waitFor(() => !$("practice").hidden, 20000, "handed-over score open");
r.handedOver = $("title").value ?? $("title").textContent;
localStorage.removeItem("partsong.relay");
r.ok = r.offeredWhenEmpty && r.empty.noSending && /no scores here yet/.test(r.empty.says) && r.offer === "Add “Pasted” (1 page) to your scores?" && r.cardClosed && /Pasted/.test(r.handedOver ?? "");
window.result = r;
