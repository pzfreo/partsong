// While photos are being added each has a place among the pages at once, Read
// music waits, and more added meanwhile come after them, in the order chosen,
// though a later one is ready sooner. One that can't be read leaves no place.
const $ = (id) => document.getElementById(id), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await sleep(50); } return false; };
const photo = async (w, h, name) => { const c = new OffscreenCanvas(w, h), x = c.getContext("2d"); x.fillStyle = "#eee"; x.fillRect(0, 0, w, h); return new File([await c.convertToBlob({ type: "image/jpeg" })], name, { type: "image/jpeg" }); };
const real = window.createImageBitmap; // getting a photo ready: slow, the first most of all
let n = 0;
window.createImageBitmap = async (...a) => { await sleep([1500, 900, 100][n++] ?? 100); return real(...a); };
const add = (id, ...files) => { const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); $(id).files = dt.files; $(id).dispatchEvent(new Event("change")); };
const tiles = () => [...$("pages").children].map((li) => (li.className === "coming" ? li.textContent : "page " + li.querySelector(".num").textContent));
localStorage.setItem("skipgc", "t");
await sleep(500); $("new-scan").click(); await sleep(300);
const [a, b, c] = [await photo(300, 400, "a.jpg"), await photo(310, 400, "b.jpg"), await photo(320, 400, "c.jpg")];
const r = {};
add("gallery", a, b);
r.atOnce = tiles(); r.readWaits = $("recognise").disabled;
await sleep(300); add("camera", c); r.another = tiles(); await shot();
await until(() => $("pages").querySelector("img")); r.firstIn = tiles();
await until(() => !$("pages").querySelector(".coming")); await sleep(200); r.all = tiles(); r.readReady = !$("recognise").disabled;
r.widths = []; for (const img of $("pages").querySelectorAll("img")) { await img.decode(); r.widths.push(img.naturalWidth); }
add("gallery", new File(["not a picture"], "bad.jpg", { type: "image/jpeg" })); await until(() => !$("pages").querySelector(".coming")); await sleep(200);
r.afterBad = tiles(); r.said = $("status").textContent;
// What couldn't be added is still said when a batch behind it is done.
add("gallery", new File(["not a picture"], "bad2.jpg", { type: "image/jpeg" })); add("camera", a); await until(() => !$("pages").querySelector(".coming") && !$("recognise").disabled); await sleep(200);
r.stillSaid = $("status").textContent; r.four = tiles().length;
const is = (x, ...y) => JSON.stringify(x) === JSON.stringify(y);
r.ok = is(r.atOnce, "Adding page 1…", "Adding page 2…") && r.readWaits && r.another.length === 3 && is(r.firstIn, "page 1", "Adding page 2…", "Adding page 3…")
  && is(r.all, "page 1", "page 2", "page 3") && r.readReady && is(r.widths, 300, 310, 320) && is(r.afterBad, "page 1", "page 2", "page 3") && /Couldn't add bad.jpg/.test(r.said)
  && /Couldn't add bad2.jpg/.test(r.stillSaid) && !/bad.jpg/.test(r.stillSaid) && r.four === 4;
window.result = r;
