// Removing a reported score from a device where reports are looked at: the Add
// card's "Remove shared copy" (app.js, offerRemoval) and the relay's /remove.
// Not shown without the team's code, or with the old mark set by hand; a wrong
// code is refused (403); the right one removes the copy in two taps: the link
// then answers 404 and the copy can't be put back (409). The same for the
// pages sent with a problem report.
// Needs the relay running locally with this test's code as the team's: in relay/,
//   npx wrangler dev --port 8787 --var "ORIGINS:http://localhost:8765" --var "REPORTS_HASH:cbd02cfdb98ca5b37ea10cb40191d5d9837f6db234854293da0f8e0b897f4f40"
//   CHROME_FLAGS="--mute-audio --host-resolver-rules=MAP gc.zgo.at ~NOTFOUND" \\
//     node scripts/headless-test.mjs http://localhost:8765/index.html out.json 180 tests/drive-remove.js
const CODE = "partsong-remove-test";
const RELAY = "http://localhost:8787";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } throw new Error("timeout waiting for " + label); };
localStorage.setItem("partsong.relay", RELAY);
await waitFor(() => $("header-version").textContent, 20000, "the app starting"); // (its listener for a link is set by then)
const pages = [await (await fetch("/testdata/huron_0.musicxml")).text()];
const images = [await (await fetch("/testdata/huron_0.png")).blob()];
const { shareableScore } = await import("/share.js");
const share = async (e) => (await shareableScore({ id: crypto.randomUUID(), created: Date.now(), ...e })).link.split("#")[1];
const score = await share({ title: "Remove test", pages, images });
const reportPages = await share({ title: "Pages from a problem report", pages: [], images });
const open = async (h, label) => { location.hash = h; await waitFor(() => !$("import-offer").hidden, 20000, label); await sleep(700); return { says: $("import-question").textContent, remove: !$("import-remove").hidden }; };
const close = async () => { $("import-no").click(); await sleep(200); };
const at = (h) => RELAY + "/s/" + h.slice(2, 24);
const status = (h) => fetch(at(h), { cache: "reload" }).then((x) => x.status);
const r = {};
// (A score here already: someone new is shown a tapped link's score without the question, app.js offerImport.)
await (await import("/db.js")).put({ id: "rm-seed", title: "Already here", created: 1, pages, images });
r.noCode = await open(score, "offer, no code"); await close();
localStorage.setItem("partsong.reports", "1");
r.byHand = await open(score, "offer, set by hand"); await close();
localStorage.setItem("partsong.reports", "not-the-right-code");
r.wrong = await open(score, "offer, wrong code");
$("import-remove").click(); await sleep(100); r.wrong.first = $("import-remove").textContent;
$("import-remove").click(); await waitFor(() => /Couldn't remove/.test($("import-remove").textContent), 10000, "refusal"); r.wrong.second = $("import-remove").textContent;
r.wrong.still = await status(score);
await close();
localStorage.setItem("partsong.reports", CODE);
r.right = await open(score, "offer, right code");
$("import-remove").click(); await sleep(100); r.right.first = $("import-remove").textContent;
$("import-remove").click(); await waitFor(() => $("import-offer").hidden && !$("toast").hidden, 10000, "removed"); r.right.toast = $("toast").textContent;
r.after = await status(score);
// Whoever kept the encrypted copy can't put it back.
r.putBack = await fetch(at(score), { method: "PUT", body: new Blob(["PSR1", new Uint8Array(40)]) }).then((x) => x.status);
// This browser's kept copy went too: the link says it has expired here.
await sleep(500);
r.reopened = await open(score, "expired notice"); await close();
r.again = await fetch(RELAY + "/remove", { method: "POST", body: JSON.stringify({ id: score.slice(2, 24), code: CODE }) }).then((x) => x.status);
r.pages = await open(reportPages, "report pages");
$("import-remove").click(); await sleep(100); $("import-remove").click(); await waitFor(() => $("import-offer").hidden, 10000, "pages removed");
r.pagesAfter = await status(reportPages);
r.badId = await fetch(RELAY + "/remove", { method: "POST", body: JSON.stringify({ id: "x", code: CODE }) }).then((x) => x.status);
r.ok = !r.noCode.remove && !r.byHand.remove && r.wrong.remove && /Tap again/.test(r.wrong.first) && /\(403\)/.test(r.wrong.second) && r.wrong.still === 200 &&
  r.right.remove && /^Add/.test(r.right.says) && /^Shared copy removed/.test(r.right.toast) && r.after === 404 && r.putBack === 409 && /expired/.test(r.reopened.says) && !r.reopened.remove && r.again === 410 &&
  r.pages.remove && /as a new scan/.test(r.pages.says) && r.pagesAfter === 404 && r.badId === 400;
window.result = r;
