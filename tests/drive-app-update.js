// The apps' word that their store has a newer version (app.js,
// checkForAppUpdate). Run on a site folder stamped 479, with an Android and
// then an iPhone USER_AGENT, at http://127.0.0.1:8765/privacy.html (any page
// but the app's), and INIT_SCRIPT="$(cat tests/app-update-init.js)".
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const android = /Android/.test(navigator.userAgent);
const listing = (latest, oldest = 0) => android
  ? { play: "https://play.google.com/store/apps/details?id=app.partsong", playVersion: latest, playOldest: oldest, appStoreId: "", appStoreVersion: 999 }
  : { play: "https://play.google.com/x", playVersion: 999, appStoreId: "123", appStoreVersion: latest, appStoreOldest: oldest };
const f = document.createElement("iframe");
f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:99";
document.body.append(f);
let n = 0;
async function open(stores, askedNow = false) {
  f.src = "about:blank"; // (the page before gone, so that it can't ask in this one's place)
  await sleep(500);
  localStorage.setItem("test.stores", JSON.stringify(stores));
  if (!askedNow) localStorage.setItem("partsong.appUpdate.asked", "0");
  f.src = `/index.html?opening=${++n}`;
  // (The first check is at 10 s, or some seconds after on a busy computer: it's
  // waited for, except where there's to be none.)
  if (askedNow) await sleep(16000);
  else for (let i = 0; i < 120 && localStorage.getItem("partsong.appUpdate.asked") === "0"; i++) await sleep(250);
  await sleep(1000);
  const $ = (id) => f.contentDocument.getElementById(id);
  return { $, opened: f.contentWindow.opened, shown: !$("update-banner").hidden, text: $("update-text").textContent };
}
const r = {};
r.same = (await open(listing(479))).shown;
r.unlisted = (await open({ play: "", playVersion: 600, appStoreId: "", appStoreVersion: 600 })).shown;
let a = await open(listing(512));
r.newer = [a.shown, a.text];
a.$("update-whats-new").click();
await sleep(1500);
r.news = [...a.$("update-notes").querySelectorAll("section")].map((s) => s.dataset.version);
await shot(false);
r.askedOnce = !(await open(listing(512), true)).shown; // (asked under 10 minutes ago)
a = await open(listing(512));
a.$("update-now").click();
await sleep(300);
r.opened = [...a.opened];
r.afterUpdate = (await open(listing(512))).shown;
a = await open(listing(513));
a.$("update-later").click();
r.afterLater = (await open(listing(513))).shown;
r.slips = [];
for (const slip of ["1.520.0", "520", [520], {}, null]) r.slips.push((await open(listing(slip))).shown);
r.evenNewer = (await open(listing(520))).shown;
a = await open(listing(520, 500));
r.tooOld = [a.shown, a.text];
a.$("update-later").click();
r.tooOldAgain = (await open(listing(520, 500))).shown;
const store = android ? "Google Play" : "the App Store";
r.ok = !r.same && !r.unlisted && r.newer[0] && r.newer[1] === `Partsong v512 is on ${store} (you have v479).` &&
  r.news.join() === "503,497,494,486,483,481" && r.opened.join() === (android ? listing(0).play : "https://apps.apple.com/app/id123") &&
  r.askedOnce && !r.afterUpdate && !r.afterLater && !r.slips.includes(true) && r.evenNewer && r.tooOld[0] && /too old/.test(r.tooOld[1]) && r.tooOldAgain;
window.result = r;
