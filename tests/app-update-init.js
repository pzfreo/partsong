// For drive-app-update.js: the page as in an app (a reader that isn't asked to
// read), the live site's two files from the test's own, and what's opened noted.
try { localStorage.setItem("skipgc", "t"); } catch {} // (a test run: no problem records from it, app.js, report)
window.PartsongNativeReader = class { postMessage() {} terminate() {} addEventListener() {} };
window.opened = [];
HTMLAnchorElement.prototype.click = function () { window.opened.push(this.href); };
{
  const real = window.fetch;
  window.fetch = (url, ...rest) => {
    const u = String(url);
    if (u.startsWith("https://partsong.app/stores.json")) return Promise.resolve(new Response(localStorage.getItem("test.stores")));
    return real(u.startsWith("https://partsong.app/whats-new.html") ? u.replace("https://partsong.app", "") : url, ...rest);
  };
}
