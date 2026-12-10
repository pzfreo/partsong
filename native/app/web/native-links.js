// In the app, a link to a website or an email address opens in the phone's
// browser or mail app (the app's own pages open here, as on the site).
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href]");
  if (!a || !/^(https?:|mailto:)/.test(a.getAttribute("href"))) return;
  e.preventDefault();
  window.__TAURI__.opener.openUrl(a.href).catch(() => {});
});
