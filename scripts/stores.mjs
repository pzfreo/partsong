// Where to get the apps, onto a built site: a line on the home screen and at
// the foot of the other pages, Safari's own banner for the App Store, and
// the Play app in place of installing the site on an Android phone. All from
// stores.json; with nothing set there (no listing yet), the site is untouched.
// The apps' own pages never have it (native/app/prepare.sh doesn't run this).
// The apps read stores.json itself, from the live site (app.js,
// checkForAppUpdate): playVersion and appStoreVersion are the versions the
// stores have, put up once a store has let one out (the apps then offer it);
// playOldest and appStoreOldest, the oldest that can still open today's links
// and files (an older app says it must be updated). Installed apps rely on this
// address and these names: never rename or move them.
// Usage: node scripts/stores.mjs <site-dir> [stores.json]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, file = new URL("../stores.json", import.meta.url)] = process.argv.slice(2);
if (!dir) throw new Error("usage: stores.mjs <site-dir> [stores.json]");
const stores = JSON.parse(readFileSync(file, "utf8"));
const { play, appStoreId, appStoreSoon, why } = stores;
// The first App Store version that takes partsong.app links (Universal Links) and
// partsong://open (a library brought from Safari): until the store has it
// (appStoreVersion), the site offers iPhones only the badge, not the app's journeys
// (app.js, STORE). 0: not known yet.
const appStoreLinksFrom = stores.appStoreLinksFrom ?? 0;
if (!Number.isInteger(appStoreLinksFrom) || appStoreLinksFrom < 0) throw new Error(`stores.json: appStoreLinksFrom must be a version number such as 612, or 0: ${JSON.stringify(appStoreLinksFrom)}`);
const appStoreLinks = !!appStoreId && appStoreLinksFrom > 0 && (stores.appStoreVersion ?? 0) >= appStoreLinksFrom;
for (const store of ["play", "appStore"]) {
  const version = stores[`${store}Version`] ?? 0, oldest = stores[`${store}Oldest`] ?? 0;
  for (const n of [version, oldest]) {
    if (!Number.isInteger(n) || n < 0 || n > 99999) throw new Error(`stores.json: ${store}'s version must be the number shown in the app, such as 512 (not "1.512.0" or 512048): ${JSON.stringify(n)}`);
  }
  if (oldest > version) throw new Error(`stores.json: ${store}Oldest (${oldest}) is newer than the store's version (${version})`);
}
if (play && !play.startsWith("https://")) throw new Error("stores.json: play must be an https address (the apps open it)");
if (!play && !appStoreId) {
  console.log("stores: no listing set, nothing added");
  process.exit(0);
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// The stores' own badges, as they give them (store-google-play.png has its clear space built in).
// (data-for: on a phone, app.js hides the other kind's; a tap is counted, by the counter's own data-goatcounter-click)
const playLink = play && `<a class="store" data-for="Android" data-goatcounter-click="store-link (Android)" href="${esc(play)}" target="_blank" rel="noopener"><img src="store-google-play.png" alt="Get it on Google Play" width="155" height="60"></a>`;
const appStoreLink = appStoreId && `<a class="store" data-for="iPhone" data-goatcounter-click="store-link (iPhone)" href="https://apps.apple.com/app/id${esc(appStoreId)}" target="_blank" rel="noopener"><img src="store-app-store.svg" alt="Download on the App Store" width="120" height="40"></a>`;
// (not there yet: its badge greyed, and saying so; not a link)
const soon = !appStoreId && appStoreSoon && `<span class="store soon" data-for="iPhone"><img src="store-app-store.svg" alt="The iPhone app:" width="120" height="40"><span>Coming soon</span></span>`;
const links = [playLink, appStoreLink, soon].filter(Boolean).join(" ");
const line = `<p class="get-app">${links}${why ? ` <span class="muted">${esc(why)} <a href="get-partsong.html">Which should I use?</a></span>` : ""}</p>\n`;
// get-partsong.html says what there is: its "coming soon" lines give way to the links.
const filled = (text, name, html) => text.replace(new RegExp(`<!-- stores:${name} -->[\\s\\S]*?<!-- /stores:${name} -->`), html);
const insertBefore = (text, marks, name) => {
  for (const mark of marks) {
    const at = text.lastIndexOf(mark);
    if (at >= 0) return text.slice(0, at) + line + text.slice(at);
  }
  throw new Error(`${name}: nowhere to put the line`);
};

let pages = 0;
for (const name of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
  const path = join(dir, name);
  let text = readFileSync(path, "utf8");
  if (text.includes('class="get-app"') || text.includes('name="apple-itunes-app"')) continue; // (already done: a site folder kept between builds)
  // Safari's banner, on every page.
  if (appStoreId) text = text.replace("</head>", `  <meta name="apple-itunes-app" content="app-id=${esc(appStoreId)}">\n</head>`);
  if (name === "get-partsong.html") {
    if (play) text = filled(text, "play", `<p>${playLink}</p>`);
    if (appStoreId) text = filled(text, "appstore", `<p>The same Partsong, as an app.</p>\n    <p>${appStoreLink}</p>`);
    if (!text.includes('class="store"')) throw new Error("get-partsong.html: its store lines weren't found");
    writeFileSync(path, text);
    pages++;
    continue;
  }
  // The home screen: under the ways to add music, before the note that not every score reads perfectly.
  if (name === "index.html") text = insertBefore(text, ['<p class="muted reads-note">'], name);
  // The other pages' foot (not the legal ones).
  else if (!["privacy.html", "terms.html"].includes(name)) text = insertBefore(text, ['<p class="legal-links">', "</main>"], name);
  writeFileSync(path, text);
  pages++;
}
// app.js knows too: with a Play listing it no longer offers to install the
// site; and on a phone it shows only that phone's link.
{
  const path = join(dir, "app.js");
  const text = readFileSync(path, "utf8");
  const mark = 'const STORES = { play: "", appStore: "", appStoreLinks: false };';
  if (text.includes(mark)) writeFileSync(path, text.replace(mark, `const STORES = ${JSON.stringify({ play, appStore: appStoreId, appStoreLinks })};`));
  else if (!text.includes("const STORES = {")) throw new Error("app.js: no STORES to set");
}
if (play) {
  // (Listed, not preferred: preferring it would stop a computer's Chrome offering to install the site.)
  const path = join(dir, "manifest.webmanifest");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.related_applications = [{ platform: "play", url: play, id: "app.partsong" }];
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`stores: ${pages} page(s)${play ? ", the manifest" : ""}`);
