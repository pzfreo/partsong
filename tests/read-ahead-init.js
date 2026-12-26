// For drive-read-ahead.js: the page as in the iPhone app, with a reader that
// answers when the test says so (window.answer), noting what it was asked.
// The systems are found at once, unless window.hold; each page is handed over
// at once, unless window.handing is a promise to wait for.
try { localStorage.setItem("skipgc", "t"); } catch {} // (a test run: no problem records from it, app.js, report)
window.asked = [];
window.layouts = [];
window.steps = [];
window.PartsongNativeReader = class {
  static ahead = true;
  static on = false;
  static size() { return [1000, 1400]; }
  static progress(done, total, step) { if (step) window.steps.push(`${step} ${done}/${total}`); }
  static readsOn() { return Promise.resolve(this.on); }
  get handed() { return window.handing; }
  static notices() { return Promise.resolve(false); }
  static ready() {}
  postMessage(data) {
    const say = (d) => setTimeout(() => !this.over && this.onmessage?.({ data: d }));
    if (data.type === "init") say({ type: "ready" });
    if (data.type === "layout") {
      const answer = () => say({ type: "result", id: data.id, systems: [[[0, 100, 1000, 200]], [[0, 300, 1000, 400], [0, 500, 1000, 600]]], classes: new Uint8Array(1) });
      window.layouts.push({ ahead: data.ahead && !!data.read, answer });
      if (!window.hold) answer();
    }
    if (data.type === "recognise") window.asked.push({ id: data.id, ahead: data.ahead, size: data.image.byteLength, answer: (a) => say({ id: data.id, ...a }) });
  }
  terminate() { this.over = true; }
};
