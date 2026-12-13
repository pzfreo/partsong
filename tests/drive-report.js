// Report a problem: one tap sends it. The score goes up to the share relay
// (encrypted, as a link) and the report itself (the description, the link, the
// technical details, an address for a reply if given) goes to the relay too
// (POST /report): no email app. With the score going, the button comes first
// and the words are optional. Unticking Include the score sends it without
// one; so does a report from home (no upload), and then something must be
// written, or an address given. If the upload
// fails: try again, or untick the score. If the report can't be sent: the
// same report as an email, on the next tap. Technical details expand; Back, ✕
// and tapping outside close it.
// The local relay's database needs its tables once: in relay/,
//   npx wrangler d1 execute partsong-log --local --file schema.sql
// Needs the relay running locally: in relay/,
//   npx wrangler dev --port 8787 --var "ORIGINS:http://localhost:8765"
// then run against http://localhost:8765/index.html.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, label) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error("timeout waiting for " + label + " | status: " + document.getElementById("report-status").textContent); };
const $ = (id) => document.getElementById(id);
const setPhone = (on) => Object.defineProperty(navigator, "userAgentData", { value: { mobile: on }, configurable: true });
const setActive = (on) => Object.defineProperty(navigator, "userActivation", { value: { isActive: on }, configurable: true });
localStorage.setItem("partsong.relay", "http://localhost:8787");
setActive(true); // a script's clicks aren't taps: say the tap is still fresh (see "A slow upload")
const { entryFromRelay } = await import("/share.js");
const pages = [await (await fetch("/testdata/huron_0.musicxml")).text()];
const images = [await (await fetch("/testdata/huron_0.png")).blob()];
await new Promise((res) => { const q = indexedDB.open("partscanner", 1); q.onupgradeneeded = () => q.result.createObjectStore("scores", { keyPath: "id" }); q.onsuccess = () => { const tx = q.result.transaction("scores", "readwrite"); tx.objectStore("scores").put({ id: "h", title: "Huron", created: 1, pages, images, mine: 2 }); tx.oncomplete = res; }; });
// Neither a download nor a mailto: link goes anywhere (a mailto: would open
// this machine's mail app with a test report to bugs@partsong.app).
let mailto = null, downloaded = null;
const origClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (this.download) downloaded = this.download; else if (this.href.startsWith("mailto:")) mailto = this.href; else origClick.call(this); };
let shared = null;
navigator.canShare = () => true;
navigator.share = async (d) => { shared = d; };
const mail = () => { const u = new URL(mailto); const body = u.searchParams.get("body"); return { to: u.pathname, subject: u.searchParams.get("subject"), body, link: /#(s=[\w-]+\.[\w-]+)/.exec(body)?.[1] ?? null }; };

$("new-scan").click(); history.back(); await sleep(400);
await waitFor(() => document.querySelector("#library button"), 5000, "library").then((b) => b.click());
await sleep(500);
$("from-bar").value = 7; $("from-bar").onchange();
const openFromSettings = async () => {
  if ($("panel").hidden) { $("settings").click(); await sleep(300); }
  document.querySelector("#panel .report-open").click(); await sleep(200);
};
// What's sent to /report, and (for one step) the relay refusing it.
const sentReports = [];
let refuse = false;
const realFetch = window.fetch;
window.fetch = async (u, o) => {
  if (!String(u).endsWith("/report")) return realFetch(u, o);
  if (refuse) return new Response(null, { status: 500 });
  const res = await realFetch(u, o);
  sentReports.push({ status: res.status, ...JSON.parse(o.body) });
  return res;
};
// Sent: the card closes and a few words say so.
const sent = async (label) => { const n = sentReports.length; await waitFor(() => sentReports.length > n && $("report").hidden && !$("toast").hidden, 30000, label); return $("toast").textContent; };
const r = {};

// Phone with a score: uploaded, and the report is sent with its link. No email.
setPhone(true);
await openFromSettings();
r.buttons = [...$("report").querySelectorAll("button")].filter((b) => !b.hidden).map((b) => b.id); // send + ✕
$("report").querySelector("summary").click(); await sleep(100);
r.detailsOpen = $("report").querySelector("details").open && !$("report").hidden;
$("report").querySelector("details").open = false;
const order = () => [...$("report").querySelectorAll("#report-share, #report-text")].map((e) => e.id).join();
r.phone = { focus: document.activeElement.id, button: $("report-share").textContent, hint: $("report-steps").textContent, order: order(), textOptional: !$("report-text-optional").hidden };
$("report-text").value = "Altos get the soprano run in bar 20";
await shot(false);
$("report-share").click();
r.phone.says = await sent("sent with score");
const first = sentReports.at(-1);
const got = await entryFromRelay(/#(s=[\w-]+\.[\w-]+)$/.exec(first.link)[1]);
r.phone.sent = { status: first.status, said: first.said, hasDetails: first.details.includes("Position: Bar 7"), version: !!first.version, device: first.device, contact: first.contact, mailto };
r.phone.uploaded = { title: got.title, pages: got.pages.length, photos: got.images.length, mine: got.mine };
r.phone.after = { text: $("report-text").value, closed: $("report").hidden && !$("practice").hidden };
await shot(false);

// Without the score, and with an address for a reply.
await openFromSettings();
r.untick = { shown: !$("report-include-row").hidden, label: $("report-include-row").textContent.trim(), ticked: $("report-include").checked, buttonOn: !$("report-share").disabled };
$("report-include").click();
r.untick.button = $("report-share").textContent;
r.untick.hint = $("report-steps").textContent;
r.untick.order = order(); r.untick.textOptional = !$("report-text-optional").hidden;
$("report-text").value = "The tenors are an octave too high";
$("report-contact").value = "singer@example.org";
$("report-share").click();
r.untick.says = await sent("sent without score");
r.untick.sent = { link: sentReports.at(-1).link, contact: sentReports.at(-1).contact };
await openFromSettings();
r.untick.tickedAgainNextTime = $("report-include").checked && $("report-share").textContent === "Send report with score";
$("report-close").click(); await sleep(300);
$("report-contact").value = "";

// The upload fails: try again, or untick the score. Nothing is sent, no email.
localStorage.setItem("partsong.relay", "http://localhost:9");
const before = sentReports.length;
await openFromSettings();
$("report-text").value = "Upload to fail";
$("report-share").click();
r.failed = { status: await waitFor(() => /Couldn't upload/.test($("report-status").textContent) && $("report-status").textContent, 30000, "failed") };
r.failed.sent = sentReports.length - before; r.failed.mailto = mailto; r.failed.buttonOn = !$("report-share").disabled;
$("report-close").click(); await sleep(300);
r.closeX = $("report").hidden && !$("practice").hidden;
localStorage.setItem("partsong.relay", "http://localhost:8787");

// The report itself can't be sent: the same report as an email, on the next tap.
refuse = true;
await openFromSettings();
$("report-text").value = "Relay to refuse";
$("report-share").click();
await waitFor(() => $("report-share").textContent === "Send by email", 30000, "email offered");
r.byEmail = { status: $("report-status").textContent, mailtoBeforeTap: mailto };
$("report-share").click();
const m = mail();
r.byEmail.mail = { to: m.to, subject: m.subject, startsWithText: m.body.startsWith("Relay to refuse"), hasDetails: m.body.includes("Position: Bar 7"), link: !!m.link };
// Changing the description starts again.
$("report-text").value += " (and more)";
$("report-text").dispatchEvent(new Event("input"));
r.byEmail.resetOnEdit = $("report-share").textContent === "Send report with score";
refuse = false;
$("report").dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(300);
r.tapOutsideCloses = $("report").hidden;

// From home: no upload; nothing written, nothing sent.
$("panel-close").click(); await sleep(400);
$("back").click(); await sleep(500);
r.wentHome = !$("home").hidden;
const beforeHome = sentReports.length;
document.querySelector("#home .report-open").click(); await sleep(200);
$("report-text").value = "";
r.home = { focus: document.activeElement.id, button: $("report-share").textContent, hint: $("report-steps").textContent, includeShown: !$("report-include-row").hidden };
$("report-share").click(); await sleep(300);
r.home.empty = { says: $("report-status").textContent, sent: sentReports.length - beforeHome };
history.back(); await sleep(300);
r.backCloses = $("report").hidden && !$("home").hidden;
document.querySelector("#home .report-open").click(); await sleep(200);
// An address alone will do: we can ask.
$("report-contact").value = "singer@example.org";
$("report-share").click();
r.home.addressOnly = { says: await sent("sent with an address only"), said: sentReports.at(-1).said, contact: sentReports.at(-1).contact };
$("report-contact").value = "";
document.querySelector("#home .report-open").click(); await sleep(200);
$("report-text").value = "Nothing happens when I tap Scan";
$("report-text").dispatchEvent(new Event("input"));
$("report-share").click();
r.home.says = await sent("sent from home");
r.home.sent = { said: sentReports.at(-1).said, link: sentReports.at(-1).link, status: sentReports.at(-1).status };
r.home.stillHome = $("report").hidden && !$("home").hidden;
HTMLAnchorElement.prototype.click = origClick;
window.fetch = realFetch;

r.ok = r.buttons.join() === "report-close,report-share" && r.detailsOpen && r.phone.button === "Send report with score" &&
  r.phone.hint === "Just tap Send: the score goes straight to us. Anything you add below helps." && r.phone.order === "report-share,report-text" && r.phone.textOptional &&
  r.untick.order === "report-text,report-share" && !r.untick.textOptional && r.home.addressOnly.says === "Report sent. Thank you: we'll reply by email." && r.home.addressOnly.said === "" && r.home.addressOnly.contact === "singer@example.org" &&
  r.phone.says === "Report sent. Thank you." && r.phone.sent.status === 201 && r.phone.sent.said === "Altos get the soprano run in bar 20" && r.phone.sent.hasDetails && r.phone.sent.version && !r.phone.sent.contact && r.phone.sent.mailto === null &&
  r.phone.uploaded.title === "Huron" && r.phone.uploaded.pages === 1 && r.phone.uploaded.photos === 1 && r.phone.uploaded.mine === 2 &&
  r.phone.after.text === "" && r.phone.after.closed && r.closeX && r.phone.focus === "report-share" && r.home.focus === "report-text" && r.home.stillHome &&
  r.untick.shown && r.untick.label === "Include the score" && r.untick.ticked && r.untick.buttonOn && r.untick.button === "Send report" &&
  r.untick.hint === "It goes straight to us: there's nothing else to do." && r.untick.says === "Report sent. Thank you: we'll reply by email." &&
  r.untick.sent.link === null && r.untick.sent.contact === "singer@example.org" && r.untick.tickedAgainNextTime &&
  r.failed.status === "Couldn't upload the score (couldn't reach the link service). Try again, or untick Include the score to send the report without it." && r.failed.sent === 0 && r.failed.mailto === null && r.failed.buttonOn &&
  r.byEmail.mailtoBeforeTap === null && /^Couldn't send it from here/.test(r.byEmail.status) && r.byEmail.mail.to === "bugs@partsong.app" && r.byEmail.mail.subject === "Partsong problem: Relay to refuse" &&
  r.byEmail.mail.startsWithText && r.byEmail.mail.hasDetails && r.byEmail.mail.link && r.byEmail.resetOnEdit && r.tapOutsideCloses &&
  r.wentHome && r.home.button === "Send report" && !r.home.includeShown && r.home.empty.says === "Say what happened, or give your email, first." && r.home.empty.sent === 0 &&
  r.home.says === "Report sent. Thank you." && r.home.sent.status === 201 && r.home.sent.link === null && r.backCloses;
window.result = r;
