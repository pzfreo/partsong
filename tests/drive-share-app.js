// Share Partsong (home screen): the share sheet on a phone, counted once a share,
// and the link's own words back after the message, even after quick taps, a
// cancel, or a share sheet that needed a fresh tap.
//   node scripts/headless-test.mjs http://localhost:8765/index.html out.json 60 tests/drive-share-app.js
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(1500);
const counted = [];
window.goatcounter = { count: (o) => counted.push(o.path) };
const shared = [];
let answer = null; // null: shared; otherwise the error the share sheet throws
Object.defineProperty(navigator, "userAgentData", { value: { mobile: true }, configurable: true }); // a phone
Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
Object.defineProperty(navigator, "share", { value: async (d) => { if (answer) throw new DOMException("", answer); shared.push(d); }, configurable: true });
const b = document.querySelector("#home .share-app");
const label = b.textContent;
const r = {};
b.click(); await sleep(100); r.first = b.textContent;
b.click(); await sleep(100); // again within the 4 s
answer = "AbortError"; b.click(); await sleep(100); r.cancelled = b.textContent; // cancelled: its own words at once
answer = null; b.click(); await sleep(4300); r.after = b.textContent; // and they stay
answer = "NotAllowedError"; b.click(); await sleep(100); r.retry = b.textContent; // (a scripted tap has no user activation: "tap again")
answer = null; b.click(); await sleep(4300); r.afterRetry = b.textContent;
r.shared = shared.length; r.text = shared[0]?.text; r.counted = counted.filter((p) => p.startsWith("share-app"));
window.result = { ...r, ok: r.first === "Shared ✓" && r.cancelled === label && r.after === label && r.retry === "Tap again to share" && r.afterRetry === label
  && r.shared === 4 && r.counted.length === 4 && r.counted.every((p) => p === "share-app: shared") && r.text === "Partsong – practise your part in choral music: https://partsong.app/" };
