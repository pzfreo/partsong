// Where to get the apps, onto a built site: a line on the home screen and at
// the foot of the other pages, Safari's own banner for the App Store, and
// the Play app in place of installing the site on an Android phone. All from
// stores.json; with nothing set there (no listing yet), the site is untouched.
// The apps' own pages never have it (native/app/prepare.sh doesn't run this).
// Usage: node scripts/stores.mjs <site-dir> [stores.json]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, file = new URL("../stores.json", import.meta.url)] = process.argv.slice(2);
if (!dir) throw new Error("usage: stores.mjs <site-dir> [stores.json]");
const { play, appStoreId, why } = JSON.parse(readFileSync(file, "utf8"));
if (!play && !appStoreId) {
  console.log("stores: no listing set, nothing added");
  process.exit(0);
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// (data-for: on a phone, app.js hides the other kind's)
const playLink = play && `<a class="button store" data-for="Android" href="${esc(play)}" target="_blank" rel="noopener">Get the Android app</a>`;
const appStoreLink = appStoreId && `<a class="button store" data-for="iPhone" href="https://apps.apple.com/app/id${esc(appStoreId)}" target="_blank" rel="noopener">Get the iPhone app</a>`;
const links = [playLink, appStoreLink].filter(Boolean).join(" ");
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
    if (!text.includes('class="button store"')) throw new Error("get-partsong.html: its store lines weren't found");
    writeFileSync(path, text);
    pages++;
    continue;
  }
  // The home screen: under the ways to add music, before the beta note.
  if (name === "index.html") text = insertBefore(text, ['<p class="muted beta-note">'], name);
  // The other pages' foot (not the legal ones).
  else if (!["privacy.html", "terms.html"].includes(name)) text = insertBefore(text, ['<p class="legal-links">', "</main>"], name);
  writeFileSync(path, text);
  pages++;
}
// app.js knows too: on an Android phone it offers the Play app, not installing
// the site (a computer still can); on a phone it shows only that phone's link.
{
  const path = join(dir, "app.js");
  const text = readFileSync(path, "utf8");
  const mark = 'const STORES = { play: "", appStore: "" };';
  if (text.includes(mark)) writeFileSync(path, text.replace(mark, `const STORES = ${JSON.stringify({ play, appStore: appStoreId })};`));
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
