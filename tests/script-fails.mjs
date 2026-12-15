// One of the app's scripts fails to download as the page loads: nothing of the
// app would start, and the page looked loaded with no button working. It loads
// itself again once; if the script fails again, it says so (and only then).
// Usage: node tests/script-fails.mjs [url]  (default http://localhost:8765/index.html). Prints JSON.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const url = process.argv[2] || "http://localhost:8765/index.html";
const port = 9344;
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--mute-audio", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "chrome-"))}`, "--host-resolver-rules=MAP gc.zgo.at ~NOTFOUND", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50 && !ws; i++) {
  await sleep(200);
  try { ws = new WebSocket((await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page").webSocketDebuggerUrl); } catch {}
}
await new Promise((r) => (ws.onopen = r));
let id = 0, toFail = 0, loads = 0;
const waiting = new Map();
const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) return waiting.get(m.id)?.(m.result);
  if (m.method === "Page.frameNavigated" && m.params.frame.url.startsWith(url)) loads++;
  if (m.method !== "Fetch.requestPaused") return;
  if (toFail > 0) { toFail--; send("Fetch.failRequest", { requestId: m.params.requestId, errorReason: "ConnectionReset" }); }
  else send("Fetch.continueRequest", { requestId: m.params.requestId });
};
await send("Page.enable");
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Fetch.enable", { patterns: [{ urlPattern: "*/share.js*" }] });
const look = async () => JSON.parse((await send("Runtime.evaluate", { returnByValue: true, expression: `JSON.stringify({ started: !!document.getElementById("new-scan")?.onclick, says: document.getElementById("error-toast").hidden ? "" : document.getElementById("error-toast").textContent, hash: location.hash })` })).result.value);
const open = async (fails, hash = "") => {
  await send("Page.navigate", { url: "about:blank" });
  toFail = fails; loads = 0;
  await send("Page.navigate", { url: url + hash });
  await sleep(4000);
  return { ...(await look()), loads };
};
const r = {};
r.usual = await open(0);
r.once = await open(1, "#kept");
await send("Runtime.evaluate", { expression: "sessionStorage.clear()" });
r.twice = await open(2);
r.ok = r.usual.started && r.usual.loads === 1 && !r.usual.says && r.once.started && r.once.loads === 2 && !r.once.says && r.once.hash === "#kept" &&
  !r.twice.started && r.twice.loads === 2 && /couldn't finish loading/.test(r.twice.says);
console.log(JSON.stringify(r, null, 1));
chrome.kill();
process.exit(r.ok ? 0 : 1);
