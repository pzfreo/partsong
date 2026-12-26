// The apps send the problem log's records as the site does, named "Android app"
// and "iPhone app", with why Android closed it (MainActivity.kt, lastExit) in a
// restart's (iOS doesn't say); a test run's go to the app's own log.
// Run against http://localhost:8765/privacy.html (any page but the app's).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await new Promise((r) => Object.assign(document.createElement("canvas"), { width: 60, height: 80 }).toBlob(r, "image/jpeg"));
const seed = () => new Promise((res, rej) => {
  const q = indexedDB.open("partscanner", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" });
  q.onerror = () => rej(q.error);
  q.onsuccess = () => {
    const tx = q.result.transaction("scores", "readwrite");
    tx.objectStore("scores").put({ id: "cut", title: "Secret title", created: 1, pending: true, resumes: 0, images: [page], pages: [], settings: {} });
    tx.oncomplete = () => { q.result.close(); res(); };
  };
});
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 8 Pro; wv) AppleWebKit/537.36 Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const closed = { why: "low memory", says: "", memoryMB: 1016, secsAgo: 12 };
const html = await (await fetch("/index.html")).text();
async function open(ua, { test = false, blocked = false } = {}) {
  await new Promise((r) => { const q = indexedDB.deleteDatabase("partscanner"); q.onsuccess = q.onerror = q.onblocked = r; });
  await seed();
  const now = Date.now();
  localStorage.setItem("partsong-read-crumbs", JSON.stringify({ id: "cut", start: now - 40000, alive: now - 10000, lines: [[now - 12000, "Running TrOmr inference on staff image 3"]] }));
  if (test) localStorage.setItem("skipgc", "t"); else localStorage.removeItem("skipgc");
  const got = { sent: [], noted: [] };
  window.appStub = (w) => {
    Object.defineProperty(w.navigator, "userAgent", { get: () => ua });
    w.PartsongNativeReader = class { postMessage() {} terminate() {} static lastExit = async () => (ua === ANDROID ? closed : null); static note(line) { got.noted.push(line); } static notices = async () => false; static progress() {} static ready() {} static readsOn = async () => false; };
    got.host = w.location.hostname;
    if (blocked) { // (storage that can't be asked where records go, as where a browser blocks it)
      const get = w.Storage.prototype.getItem;
      w.Storage.prototype.getItem = function (k) { if (k === "partsong.relay") throw new Error("blocked"); return get.call(this, k); };
    }
    const real = w.fetch.bind(w);
    w.fetch = (url, init) => (String(url).endsWith("/log") ? (got.sent.push(JSON.parse(init.body)), Promise.resolve(new Response(null, { status: 201 }))) : real(url, init));
  };
  const f = document.createElement("iframe");
  document.body.append(f);
  // (written, not srcdoc, which has no host: the iPhone app's pages are at tauri://localhost)
  f.contentDocument.open();
  f.contentDocument.write(html.replace("<head>", `<head><base href="${location.origin}/"><script>parent.appStub(window)</script>`));
  f.contentDocument.close();
  for (let i = 0; i < 40 && !got.sent.length && !got.noted.length; i++) await sleep(250);
  await sleep(500);
  f.remove();
  await sleep(300);
  return got;
}
const phone = await open(ANDROID), emulator = await open(ANDROID, { test: true }), iphone = await open(IPHONE), blocked = await open(ANDROID, { blocked: true });
localStorage.removeItem("skipgc"); localStorage.removeItem("partsong-read-crumbs");
const restart = (got) => got.sent.find((s) => s.kind === "read-restarted");
const rec = restart(phone), apple = restart(iphone);
window.result = {
  rec, apple, host: phone.host, sent: [phone.sent.length, emulator.sent.length, iphone.sent.length, blocked.sent.length], noted: [phone.noted.length, emulator.noted.length, iphone.noted.length],
  ok: /^(localhost|127\.0\.0\.1)$/.test(phone.host) && !!restart(blocked) && rec?.device === "Android app" && rec.detail.closed?.why === "low memory" && rec.detail.closed.secsAgo === 12 && /staff image 3$/.test(rec.reader) && !JSON.stringify(phone.sent).includes("Secret") &&
    phone.noted.length === 0 && emulator.sent.length === 0 && emulator.noted.some((l) => /^problem record: .*read-restarted/.test(l)) &&
    apple?.device === "iPhone app" && !("closed" in apple.detail) && /staff image 3$/.test(apple.reader) && !JSON.stringify(iphone.sent).includes("Secret"),
};
