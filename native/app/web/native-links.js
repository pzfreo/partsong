// In the app, a link to a website or an email address opens in the phone's
// browser or mail app (the app's own pages open here, as on the site).
// The apps' pages say so, for what's only about the website (styles.css, .web-only).
document.documentElement.classList.add("in-app");
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href]");
  if (!a || !/^(https?:|mailto:)/.test(a.getAttribute("href"))) return;
  e.preventDefault();
  window.__TAURI__.opener.openUrl(a.href).catch(() => {});
});

// And one the page makes and clicks itself, never in the document (the
// problem report's email): the webview would try to go there ("Web page not
// available", ERR_UNKNOWN_URL_SCHEME).
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (!this.isConnected && /^(https?:|mailto:)/.test(this.getAttribute("href") ?? "")) return void window.__TAURI__.opener.openUrl(this.href).catch(() => {});
  return click.call(this);
};
