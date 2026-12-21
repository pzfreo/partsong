// Each page's last change, from git, onto a built site's sitemap.xml (<lastmod>
// after each <loc>), so search engines know which pages to read again.
// Needs the whole history (pages.yml checks it out so). Usage:
//   node scripts/sitemap-lastmod.mjs <site-dir>
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const [dir] = process.argv.slice(2);
if (!dir) throw new Error("usage: sitemap-lastmod.mjs <site-dir>");
const path = join(dir, "sitemap.xml");
let n = 0;
const text = readFileSync(path, "utf8").replace(/<loc>https:\/\/partsong\.app\/([^<]*)<\/loc>(?!\s*<lastmod>)/g, (all, page) => {
  const file = page || "index.html";
  if (!existsSync(file)) throw new Error(`sitemap.xml: no ${file} for ${page || "/"}`);
  const day = execFileSync("git", ["log", "-1", "--format=%cs", "--", file], { encoding: "utf8" }).trim();
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error(`${file}: no commit date (${JSON.stringify(day)})`);
  n++;
  return `${all}<lastmod>${day}</lastmod>`;
});
writeFileSync(path, text);
console.log(`sitemap: ${n} page(s) dated`);
