// Where to get the apps, onto a built site: a line on the home screen and at
// the foot of the other pages, Safari's own banner for the App Store, and
// Chrome's offer of the Play app in place of "Add to Home screen". All from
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
const links = [
  play && `<a class="button store" href="${esc(play)}" target="_blank" rel="noopener">Get the Android app</a>`,
  appStoreId && `<a class="button store" href="https://apps.apple.com/app/id${esc(appStoreId)}" target="_blank" rel="noopener">Get the iPhone app</a>`,
].filter(Boolean).join(" ");
const line = `<p class="get-app">${links}${why ? ` <span class="muted">${esc(why)}</span>` : ""}</p>\n`;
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
  // The home screen: under the ways to add music, before the beta note.
  if (name === "index.html") text = insertBefore(text, ['<p class="muted beta-note">'], name);
  // The other pages' foot (not the legal ones).
  else if (!["privacy.html", "terms.html"].includes(name)) text = insertBefore(text, ['<p class="legal-links">', "</main>"], name);
  writeFileSync(path, text);
  pages++;
}
if (play) {
  const path = join(dir, "manifest.webmanifest");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.related_applications = [{ platform: "play", url: play, id: "app.partsong" }];
  manifest.prefer_related_applications = true;
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`stores: ${pages} page(s)${play ? ", the manifest" : ""}`);
