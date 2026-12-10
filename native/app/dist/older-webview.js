// What pdf.js 6 uses that an older WebView lacks (Android's emulator has
// Chrome 133's; a phone's WebView updates from the Play Store). For the page
// and for pdf.js's worker.
const def = (proto, name, fn) => {
  if (!proto[name]) Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
};
for (const M of [Map, WeakMap]) {
  def(M.prototype, "getOrInsert", function (k, v) {
    if (!this.has(k)) this.set(k, v);
    return this.get(k);
  });
  def(M.prototype, "getOrInsertComputed", function (k, f) {
    if (!this.has(k)) this.set(k, f(k));
    return this.get(k);
  });
}
def(Uint8Array.prototype, "toHex", function () {
  let s = "";
  for (const b of this) s += b.toString(16).padStart(2, "0");
  return s;
});
def(Uint8Array, "fromHex", (s) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16)));
def(Uint8Array.prototype, "toBase64", function () {
  let s = "";
  for (let i = 0; i < this.length; i += 0x8000) s += String.fromCharCode(...this.subarray(i, i + 0x8000));
  return btoa(s);
});
def(Uint8Array, "fromBase64", (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
def(RegExp, "escape", (s) => String(s).replace(/[\\^$.*+?()[\]{}|\/-]/g, "\\$&"));
def(Math, "sumPrecise", (xs) => {
  let s = 0;
  for (const x of xs) s += x;
  return s;
});
def(Error, "isError", (e) => e instanceof Error);
