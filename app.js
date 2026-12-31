import { buildScore, DOUBTFUL, pageDoubt, parsePage, playOrder, spreadGutter } from "./score.js";
import { Player } from "./player.js";
import { AUDIO_RATE, audioFile } from "./audio.js";
import * as db from "./db.js";
import { rotateBlob, uprightPhoto } from "./orient.js";
import { isPdf, pdfPages } from "./pdf-pages.js";
import { pdfReading, pageXml } from "./pdf-drawing.js";
import { backupFile, backupLink, backupMax, entryFromLink, entryFromRelay, isMobile, LINK_REUSE_MS, parseScoreFile, readScoreFile, scoreFile, shareableScore, relayUrl, shareFile, shareKey, shareLink } from "./share.js";

const $ = (id) => document.getElementById(id);

// Unexpected errors show briefly on screen, so a problem on the phone can be
// screenshotted rather than just looking like a freeze.
// Recent errors and reader log lines, for bug reports.
const recentErrors = [];
const readerLog = [];
// How the reader started (models loaded, which decoder build, threads, GPU
// fallbacks): kept apart so a long read doesn't push it out of the report.
const readerSetup = [];
const SETUP_LOG = /^(Loaded |WASM threads|WebGPU run failed|Relaxed SIMD|Tuned |Tuning |Exact encoder )/;
// GPU or CPU, and cores, from those lines (the app's own reader says neither).
const readerRan = () => {
  if (NATIVE) return "the app's reader";
  const setup = readerSetup.join("\n");
  const gpu = /WebGPU run failed/.test(setup) ? "GPU gave up" : /Loaded \S+ on webgpu|Exact encoder on WebGPU: self-test passed/.test(setup) ? "GPU" : "CPU";
  const threads = Number(/WASM threads: (\d+)/.exec(setup)?.[1] ?? 0);
  return `${gpu}, ${threads > 1 ? "cores" : "1 core"}`;
};
const remember = (list, item, max) => {
  list.push(`${new Date().toISOString().slice(11, 19)} ${item}`);
  if (list.length > max) list.shift();
};

// The kind of device, for counting errors by it (never anything finer).
// (iPadOS asks for desktop sites, so it looks like a Mac with a touch screen.)
const ua = navigator.userAgent;
// The native app (native/): its own reader in the worker's place, and this page inside it.
const NATIVE = !!window.PartsongNativeReader;
// (for those who've asked their device for less motion: scrolling goes straight there)
const SMOOTH = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
const iDevice = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
// Apps' built-in browsers (Instagram, Facebook, Messenger) keep little storage
// and memory: the music reader is best downloaded in the phone's own browser.
// Apps' own browsers (Google, Instagram, Facebook...) add scripts of their own
// to pages and, on iPhones, can't run the reader on several cores; scores
// saved there don't show in Safari or Chrome. Which app, and which browser to
// suggest instead (Safari on an iPhone or iPad, Chrome on Android).
const inAppName = /Instagram/.test(ua) ? "Instagram" : /FBAN|FBAV|FB_IAB/.test(ua) ? "Facebook" : /Messenger/.test(ua) ? "Messenger"
  : /GSA\//.test(ua) ? "the Google app" : /LinkedInApp/.test(ua) ? "LinkedIn" : /Snapchat/.test(ua) ? "Snapchat" : /\bLine\//.test(ua) ? "LINE"
  : !NATIVE && /Android/.test(ua) && /; wv\)/.test(ua) ? "an app" : "";
const inAppBrowser = !!inAppName;
const realBrowser = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "Safari" : "Chrome";
const IN_APP_TIP = ` This is ${inAppName}'s own browser: open partsong.app in ${realBrowser} instead.`;
const VERSION = new URL(import.meta.url).searchParams.get("v") || "dev";
// The deploy that built this script (stamped by scripts/stamp-version.mjs). It
// differs from VERSION, the version the page asked for, when an old cached page
// got a newer script: GitHub Pages ignores ?v=, so the service worker can keep
// a newer app.js under an old version's name. The old page lacks the newer
// script's elements and the app broke on opening (2 and 7 Dec). Drop that copy
// and load again, once a tab: usually the page comes fresh then (on a slow
// network the cache may still have the old one: counted "still mixed").
const BUILT = "dev";
const firstVersionReload = () => {
  try {
    if (sessionStorage.getItem("version-reload")) return false;
    sessionStorage.setItem("version-reload", `${VERSION} got ${BUILT}`);
    return true;
  } catch {
    return false; // no storage: no way to stop a loop, so no reload
  }
};
if (BUILT !== "dev" && VERSION !== BUILT && firstVersionReload()) {
  try {
    for (const n of await caches.keys()) await (await caches.open(n)).delete(import.meta.url);
  } catch {}
  location.reload();
  await new Promise(() => {}); // the rest of the app waits for the reload
}
// Deploys are numbered by how many commits main has (see pages.yml), so a
// newer version always has a bigger number.
const shownVersion = (v) => (/^\d+$/.test(v) ? `v${v}` : v);
const SHOWN_VERSION = shownVersion(VERSION);
// A test build (579_b63, native/app/stamp.sh) makes its links to the test site,
// and its Android app opens those (native/app/prepare.sh): the test site's
// shared-score page and the test app can be tried together. share.js reads it too.
const TEST_BUILD = /_b\d+$/.test(VERSION);
const LINK_BASE = TEST_BUILD ? "https://partsong-test.vercel.app/" : "https://partsong.app/";
globalThis.PARTSONG_LINK_BASE = LINK_BASE;
const deviceKind = /iPhone|iPod/.test(ua) ? "iPhone" : iDevice ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "other";
// Counts by device carry the version too, to see whether a fix worked.
const deviceTag = `${deviceKind} ${SHOWN_VERSION}`;
// Shown with the version: the site, or which app.
const VERSION_AND_PLACE = `${SHOWN_VERSION} · ${NATIVE ? `${deviceKind} app` : "web"}`;

// where: the file and line it was thrown from, for uncaught errors ("app.js:2848").
// detail: the error's kind, for one with no stack (Safari's DOMExceptions,
// "Internal error" in practice: nothing said where it came from).
function showError(message, where = "", stack = "", detail = {}) {
  remember(recentErrors, message, 10);
  report("error", message, { place: stack || where, detail: { ...detail, recent: recentActions() } });
  // Counted once per kind of error a visit, as "error (Android): …".
  const reason = failureReason(message) + (where && ` @ ${where}`);
  showError.counted ??= new Set();
  if (!showError.counted.has(reason)) {
    showError.counted.add(reason);
    track(`error (${deviceTag})`);
    track(`error (${deviceTag}): ${reason}`);
  }
  const el = $("error-toast");
  el.textContent = `Something went wrong: ${message}`;
  el.hidden = false;
  clearTimeout(showError.timer);
  showError.timer = setTimeout(() => (el.hidden = true), 8000);
}
// Only errors from Partsong's own code: a browser extension's script in the
// page reports through here too (seen: "reading 'M_ID'" on Windows), and a
// script from another site reports only "Script error.", with no file.
const originOf = (url) => {
  try {
    return new URL(url).origin; // blob:https://partsong.app/… gives the page's
  } catch {
    return "";
  }
};
// The first frame of ours in a stack: "app.js:2848" (Chrome's "at f (…/app.js?v=3:2848:9)", Safari's "f@…/app.js:2848:9").
const whereFrom = (stack) => String(stack ?? "").match(/([\w.-]+\.m?js)(?:\?[^:\s)]*)?:(\d+)/)?.slice(1, 3).join(":") ?? "";
// Partsong's code is all in .js files: a stack whose frames are on the page
// itself (".../:512:420") is a script injected into the page, such as the
// Google app's own browser's ("Na", iPhone, 25 Nov), not ours.
const injected = (stack) => !whereFrom(stack) && /https?:\/\/[^\s()]*\/(\?[^\s:()]*)?:\d+:\d+/.test(String(stack ?? ""));
window.addEventListener("error", (e) => {
  if (e.message === "Script error." || (e.filename && originOf(e.filename) !== location.origin)) return;
  // (The page's own address, not a .js file; a blob: worker is ours.)
  const at = e.filename ? new URL(e.filename) : null;
  if (injected(e.error?.stack) || (/^https?:$/.test(at?.protocol) && !/\.m?js$/.test(at.pathname))) return;
  const file = e.filename?.split("/").at(-1).split("?")[0];
  showError(e.message, whereFrom(e.error?.stack) || (file ? `${file}:${e.lineno}` : ""), e.error?.stack);
});
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  if (injected(r?.stack)) return;
  showError(r?.message ?? String(r), whereFrom(r?.stack), r?.stack, { name: r?.name, type: r?.constructor?.name, code: r?.code });
});
// What the singer did last (buttons pressed, events counted), with seconds
// before now, so an error with no stack can be placed: "play-btn 3s".
const actions = [];
const noteAction = (what) => {
  actions.push([Date.now(), String(what).slice(0, 60)]);
  if (actions.length > 12) actions.shift();
};
// A reload for an old page with a newer script (see BUILT), counted once a tab
// with whether it mended it; early, so a page that's still mixed counts before
// it breaks. (Reading storage throws where the browser blocks site data.)
try {
  const r = sessionStorage.getItem("version-reload");
  if (r && !r.endsWith(" counted")) {
    sessionStorage.setItem("version-reload", `${r} counted`);
    track(`version-reload (${deviceKind}): ${VERSION === BUILT ? "mended" : "still mixed"}`);
  }
} catch {}
const recentActions = () => actions.map(([t, a]) => `${a} ${Math.round((Date.now() - t) / 1000)}s`).join(", ");
document.addEventListener("click", (e) => {
  // Only ids: an element's text could be a score's title, which is never sent.
  const el = e.target.closest?.("[id]");
  if (el) noteAction(el.id);
}, true);
window.reportError ??= (e) => showError(e?.message ?? String(e));
const OSMD_URL = "lib/opensheetmusicdisplay@2.2.0/build/opensheetmusicdisplay.min.js"; // scripts/fetch-libs.sh
const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

// ---------- library (per-device, in IndexedDB; see db.js) ----------

// A change to a saved score that couldn't be kept (storage full) is said, and
// logged once a visit: it showed on the screen, and was gone the next time.
// quiet: one the app makes by itself, not said.
const updateEntry = (id, changes, quiet = false) =>
  db.update(id, changes).catch((e) => {
    console.error("save failed", e);
    const full = /quota/i.test(`${e?.name} ${e?.message}`);
    report("error", `save failed: ${e?.name ?? "error"}`, { detail: { what: Object.keys(changes).join(","), message: String(e?.message ?? e).slice(0, 200) } });
    if (!quiet) toast(`Couldn't save that change${full ? ": this device's storage is full" : ""}. It will be lost when you close the score.`);
  });

// Object URLs for photos currently on screen, released when re-rendered.
const photoUrls = { library: [], practice: [] };
function photoUrl(group, blob) {
  const url = URL.createObjectURL(blob);
  photoUrls[group].push(url);
  return url;
}
function releasePhotos(group) {
  photoUrls[group].forEach((u) => URL.revokeObjectURL(u));
  photoUrls[group] = [];
}

// ---------- navigation ----------

const screens = ["home", "scan", "practice"];
// Each screen (and the open settings panel) is a history entry, so the phone's
// back button steps back through the app instead of leaving it.
// nav: "push" a new entry, "replace" the current one, or "none" (from popstate).
// The score's title (tap to rename) and Share take the app's name's place in
// the bar at the top while a score is open: more of the screen for the music.
document.querySelector("header").insertBefore(document.querySelector(".title-row"), $("header-version"));
function show(name, nav = "push") {
  for (const s of screens) $(s).hidden = s !== name;
  $("back").hidden = name === "home";
  document.querySelector("header").classList.toggle("on-score", name === "practice");
  if (name !== "practice") {
    setBig(false);
    resetZoom();
    player?.stop();
    endMarkup(false);
    releasePhotos("practice");
    $("photo-list").replaceChildren();
    $("panel").hidden = $("panel-backdrop").hidden = true;
    document.documentElement.classList.remove("sheet-over");
  }
  if (name === "home") renderLibrary();
  if (name !== "home" && nav === "push") history.pushState({ screen: name }, "");
  if (name !== "home" && nav === "replace") history.replaceState({ screen: name }, "");
  window.scrollTo(0, 0);
}

// Every history entry says how many entries it is from home, so the header's
// Back gets there in one step whatever led here: Read again, Fix systems and
// an import put a screen on top of an open score and its panel, and Back
// (which assumed one or two entries) landed on the panel instead.
{
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = (state, ...rest) => push({ ...state, depth: (history.state?.depth ?? 0) + 1 }, ...rest);
  history.replaceState = (state, ...rest) => replace(state && { ...state, depth: history.state?.depth ?? (state.screen ? 1 : 0) }, ...rest);
}
function goHome() {
  // (Entries from before they were counted: the panel or mark-up is two from home.)
  const depth = history.state?.depth ?? (history.state?.panel || history.state?.markup ? 2 : history.state?.screen ? 1 : 0);
  if (depth) history.go(-depth);
  else show("home", "none");
}
$("back").onclick = goHome;

// Back/forward: make the screen match the history entry landed on (overlays,
// settings panel and mark-up mode are part of the entry), rather than closing
// things blindly, so they never get out of step with the history.
window.addEventListener("popstate", (e) => {
  const st = e.state ?? {};
  if (!st.report) closeReport(false);
  if (!st.about) closeAbout(false);
  if (!st.backup) closeBackup(false);
  if (!st.video && !$("intro-video").hidden) closeVideo(false);
  if (!st.zoom) closeZoom(false);
  if (st.screen && !$(st.screen).hidden) {
    if (st.screen === "practice") {
      setPanel(!!st.panel, false, st.pane ?? "part");
      if (!st.markup) endMarkup(false);
    }
  } else show("home", "none");
});

// ---------- bug reports (emailed to bugs@partsong.app) ----------

const REPORT_TO = "bugs@partsong.app";
$("header-version").textContent = VERSION_AND_PLACE;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const duration = (secs) => (secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`);

function diagnostics() {
  const screen = ["home", "scan", "practice"].find((s) => !$(s).hidden) || "?";
  const lines = [
    `Partsong ${VERSION_AND_PLACE} · ${location.host}`,
    `Device: ${navigator.userAgent}`,
    `Screen: ${innerWidth}×${innerHeight} @${devicePixelRatio}x` +
      (navigator.deviceMemory ? ` · ${navigator.deviceMemory} GB RAM` : "") +
      ` · ${navigator.onLine ? "online" : "offline"}`,
    `On: ${screen}`,
  ];
  if (screen === "practice" && current && score) {
    const marks = Object.keys(current.manual ?? {}).length;
    lines.push(
      `Score: "${current.title}" · ${plural(current.pages.length, "page")} · ${plural(current.images?.length ?? 0, "photo")} · ${plural(score.measures.length, "bar")}`,
      `Position: ${$("position").textContent} · from bar ${$("from-bar").value} to ${$("to-bar").value}`,
      `Part: ${marks ? `${marks} of ${score.systems.length} systems marked` : score.lines[current.mine]?.label ?? "?"}` +
        ` · pitch ${current.octave} · sound ${$("instrument").value} · tempo ${$("tempo").value} · others ${$("others").value}%` +
        ` · view ${$("read-view").hidden ? "pages" : "as read"}`,
      `Parts: ${score.lines.map((l) => l.label).join(", ")}`,
    );
    // The sound's buffer, and how often it ran dry where the browser says (Chrome's playbackStats).
    const ctx = player?.ctx, stats = ctx?.playbackStats;
    if (ctx) lines.push(`Sound: ${ctx.sampleRate} Hz · latency ${Math.round((ctx.baseLatency ?? 0) * 1000)} + ${Math.round((ctx.outputLatency ?? 0) * 1000)} ms · ` +
      (stats ? `ran dry ${stats.underrunEvents} times (${Math.round(stats.underrunDuration * 1000)} ms) in ${Math.round(stats.totalDuration)} s` : "dropouts not told"));
  }
  if (screen === "scan") lines.push(`Scan: ${scan.pages.length} pages · status: ${$("status").textContent.replace(/\n/g, " | ")}`);
  if (recentErrors.length) lines.push("", "Recent errors:", ...recentErrors);
  const setup = [...(tunedResult() ? [`Tuned encoder (saved): ${tunedResult()}`] : []), ...readerSetup];
  if (setup.length) lines.push("", "Music reader setup:", ...setup);
  if (readerLog.length) lines.push("", "Music reader log:", ...readerLog.slice(-25));
  return lines.join("\n");
}

// After "couldn't find music it can read", asked (Send it to us): the report carries the
// pages (up to 3), so we can see whether the reader missed real music.
const reportPages = () => (!$("scan").hidden && !$("no-music-send").hidden ? scan.pages.filter((p) => !p.xml).slice(0, 3) : []);
const NO_MUSIC_REPORT = "Partsong couldn't find music on this page, but it's there.";
function openReport(e) {
  $("report-diag").textContent = diagnostics();
  const n = reportPages().length;
  // Filled in for the "Should this have worked?" question only (it used to stay
  // for every later report).
  const fromAsk = n > 0 && !!e?.currentTarget?.closest?.("#no-music-send");
  const text = $("report-text").value.trim();
  if (fromAsk && !text) $("report-text").value = NO_MUSIC_REPORT;
  else if (!fromAsk && text === NO_MUSIC_REPORT) $("report-text").value = "";
  // What can go with it: the unread pages, or the open score. Ticked to start
  // with; unticked, the report goes without it.
  const what = n ? (n > 1 ? "pages" : "page") : !$("practice").hidden && current ? "score" : "";
  $("report-include-row").hidden = !what;
  $("report-include").checked = true;
  $("report-include-label").textContent = `Include the ${what}`;
  reportLabels();
  $("report").hidden = false;
  history.pushState({ ...history.state, report: true }, "");
  // (With the score going, Send is all that's asked: the keyboard stays down and the button in view.)
  (what ? $("report-share") : $("report-text")).focus();
}
// What goes with the report (the pages or score, if ticked).
const reportIncludes = () => !$("report-include-row").hidden && $("report-include").checked;
function reportLabels() {
  const n = reportPages().length;
  const what = !reportIncludes() ? "" : n ? (n > 1 ? "pages" : "page") : "score";
  const button = !what ? "Send report" : n ? `Send report with the ${what}` : "Send report with score";
  $("report-share").textContent = $("report-share").dataset.label = button;
  $("report-status").textContent = "";
  reportPrepared = null;
  $("report-share").disabled = false;
  // With the score or pages going too, sending is all that's asked: the button
  // comes first and the words are optional. Without, it follows what's written.
  $("report-text-optional").hidden = !what;
  $("report-send").parentNode.insertBefore($("report-send"), what ? document.querySelector('label[for="report-text"]') : $("report").querySelector("details"));
  $("report-steps").textContent = what
    ? `Just tap Send: the ${what} ${n > 1 ? "go" : "goes"} straight to us. Anything you add below helps.`
    : "It goes straight to us: there's nothing else to do.";
}
$("report-include").onchange = reportLabels;
for (const b of document.querySelectorAll(".report-open")) b.onclick = openReport;
$("no-music-yes").addEventListener("click", () => track("no-music-ask: send"));
$("no-music-no").onclick = () => {
  $("no-music-send").hidden = true;
  track("no-music-ask: no thanks");
};

// A few words over whatever screen is showing, for a few seconds.
function toast(words) {
  const t = $("toast");
  t.textContent = words;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 5000);
}
function closeReport(nav = true) {
  $("report").hidden = true;
  if (nav && history.state?.report) history.back();
}
$("report-close").onclick = () => closeReport();
// A block body: an onclick returning false cancels the click, which stopped
// "Technical details" opening.
$("report").onclick = (e) => {
  if (e.target === $("report")) closeReport();
};

// About: version, privacy, licence (AGPL: the source link is the offer of
// source to network users) and third-party credits.
function openAbout() {
  $("about-version").textContent = VERSION_AND_PLACE;
  $("about").hidden = false;
  history.pushState({ ...history.state, about: true }, "");
}
for (const b of document.querySelectorAll(".about-open")) b.onclick = openAbout;
function closeAbout(nav = true) {
  $("about").hidden = true;
  if (nav && history.state?.about) history.back();
}
$("about-close").onclick = () => closeAbout();

// The getting-started video, played over the start screen (it was only on the
// Help page, and few went there: 12 Help visits to 330 home visits, 10–13 Nov).
function openVideo() {
  // From About: the video takes About's place in the history, so Back closes it.
  const fromAbout = !$("about").hidden;
  if (fromAbout) closeAbout(false);
  $("intro-video").hidden = false;
  history[fromAbout && history.state?.about ? "replaceState" : "pushState"]({ ...history.state, about: false, video: true }, "");
  $("intro-video-player").play().catch(() => {});
}
for (const b of document.querySelectorAll(".video-open")) b.onclick = openVideo;
function closeVideo(nav = true) {
  $("intro-video-player").pause();
  $("intro-video").hidden = true;
  if (nav && history.state?.video) history.back();
}
$("intro-video-close").onclick = () => closeVideo();
$("intro-video").onclick = (e) => {
  if (e.target === $("intro-video")) closeVideo();
};
$("intro-video-player").addEventListener("play", () => track("video-play (start screen)", "Getting started video"), { once: true });

// One button, and it's sent: the score (or the unread pages) goes up to the
// share relay, encrypted like a shared link (share.js), and the report itself
// (the description, that link, the details, an address for a reply if given)
// goes to the relay too (POST /report). No email app: of 32 reports started in
// six weeks to 13 Dec 2026, when an email opened to be sent, 3 arrived. If the
// upload fails, try again, or untick Include the score. Only if the report
// itself can't be sent is the email offered instead (Send by email).
let reportPrepared = null; // { mail }: the email instead, ready, waiting for a tap
async function sendReport(record) {
  // (Tests run on localhost: only to a relay of their own. The iPhone app's pages are at tauri://localhost.)
  if (!NATIVE && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !localStorage.getItem("partsong.relay")) return false;
  try {
    // (A string body is text/plain: a "simple" request, with no preflight.)
    const res = await fetch(relayUrl() + "/report", { method: "POST", body: JSON.stringify(record), signal: AbortSignal.timeout(20000) });
    return res.status === 201;
  } catch {
    return false;
  }
}
const reportEntry = () => {
  const blobs = reportPages().map((p) => p.blob);
  if (blobs.length) return { id: crypto.randomUUID(), title: "Pages from a problem report", created: Date.now(), pages: [], images: blobs };
  return !$("practice").hidden && current ? liveEntry(current) : null;
};
// A mailto: link opens only straight after a tap (Chrome refuses it later):
// after a slow upload, the button opens it on the next tap.
function openMail() {
  Object.assign(document.createElement("a"), { href: reportPrepared.mail }).click(); // tests stub it so no mail app opens
  $("report-status").textContent = "Your email app should open with the report. Send it from there.";
}
$("report-share").onclick = async () => {
  if (reportPrepared) return openMail();
  const button = $("report-share");
  const status = $("report-status");
  const said = $("report-text").value.trim();
  if (!said && !reportIncludes() && !$("report-contact").value.trim()) {
    status.textContent = "Say what happened, or give your email, first.";
    return $("report-text").focus();
  }
  track("report");
  const what = $("report-text").value.trim().split("\n")[0].slice(0, 60);
  const title = `Partsong problem${what ? `: ${what}` : ""}`;
  const pageCount = reportIncludes() ? reportPages().length : 0;
  const entry = reportIncludes() ? reportEntry() : null;
  const thing = pageCount ? (pageCount > 1 ? "pages" : "page") : "score";
  button.disabled = true;
  try {
    let link = null;
    if (entry) {
      if (pageCount) track("report-with-pages");
      status.textContent = `Uploading the ${thing}…`;
      const made = await shareableScore(entry);
      link = made.link;
      if (!link) {
        status.textContent = `Couldn't upload the ${thing} (${made.why}). Try again, or untick Include the ${thing} to send the report without it.`;
        return;
      }
    }
    let details = $("report-diag").textContent;
    if (details.length > 5000) details = details.slice(0, 5000) + "\n…(trimmed)";
    status.textContent = "Sending…";
    const contact = $("report-contact").value.trim();
    if (await sendReport({ visit: VISIT, version: SHOWN_VERSION, device: deviceKind, said, link, contact, details })) {
      track("report-sent");
      $("report-text").value = "";
      closeReport();
      toast(`Report sent. Thank you${contact ? ": we'll reply by email" : ""}.`);
      return;
    }
    // It couldn't be sent from here: the same report as an email, on the next tap.
    track("report-by-email");
    const body = `${said || "(no description)"}\n\n` +
      (link ? `The ${thing} (opens in Partsong): ${link}\n\n` : "") + `---\n${details}`;
    reportPrepared = { mail: `mailto:${REPORT_TO}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}` };
    button.textContent = "Send by email";
    status.textContent = "Couldn't send it from here. Tap Send by email to send it from your email app instead.";
  } catch (e) {
    reportPrepared = null;
    status.textContent = `Couldn't prepare the report: ${e.message}`;
  } finally {
    button.disabled = false;
  }
};
// A changed description needs a new email (and after one is sent, more can be).
$("report-text").addEventListener("input", () => {
  $("report-share").disabled = false;
  if (!reportPrepared) return;
  reportPrepared = null;
  $("report-share").textContent = $("report-share").dataset.label;
});
// ---------- updates: tell people (installed apps rarely restart) ----------

// A deploy stamps its version into index.html (scripts/stamp-version.mjs).
// When the app comes back to the screen, or every 30 minutes, fetch the page
// fresh and compare; if it's newer, offer a reload rather than forcing one.
// Whether people take updates is counted (GoatCounter): offered, Later and
// Update, each at most once per opening (Later's banner comes back), with the
// device and the versions.
let lastUpdateCheck = 0;
let updateTag = "";
const updateCounted = new Set();
const countUpdate = (what) => updateCounted.has(what) || (updateCounted.add(what), track(`update-${what} (${updateTag})`, undefined, what === "now" ? 0 : 30));
// The apps can't reload into a new version: their store has it. They ask the
// site which version that is (stores.json: set when a store has let one out),
// each time they open or come back into view, at most every 10 minutes (the
// privacy page says so), and Update goes to the store. Later is for a week, and so is Update
// (the store may not have it for this phone yet), unless this version is too
// old for today's links and files (stores.json's "Oldest").
let appUpdate = null;
const APP_UPDATE_KEY = "partsong.appUpdate.later", APP_ASKED_KEY = "partsong.appUpdate.asked";
function snoozeAppUpdate() {
  if (appUpdate && !appUpdate.tooOld) try { localStorage.setItem(APP_UPDATE_KEY, `${appUpdate.latest} ${Date.now()}`); } catch {}
}
async function checkForAppUpdate() {
  if (!navigator.onLine || !$("update-banner").hidden) return;
  try {
    const since = Date.now() - Math.max(lastUpdateCheck, Number(localStorage.getItem(APP_ASKED_KEY)) || 0);
    if (since >= 0 && since < 10 * 60000) return; // (asked as the app opens or comes back into view, at most every 10 minutes)
    lastUpdateCheck = Date.now();
    localStorage.setItem(APP_ASKED_KEY, String(lastUpdateCheck));
    const stores = await (await fetch(`https://partsong.app/stores.json?check=${Date.now()}`, { cache: "no-store" })).json();
    const android = deviceKind === "Android";
    const url = android ? stores.play : stores.appStoreId && `https://apps.apple.com/app/id${stores.appStoreId}`;
    const latest = android ? stores.playVersion : stores.appStoreVersion;
    const mine = versionNumber(VERSION);
    if (!url || !mine || !Number.isInteger(latest) || latest <= mine) return;
    const tooOld = mine < ((android ? stores.playOldest : stores.appStoreOldest) || 0);
    const [version, when] = (localStorage.getItem(APP_UPDATE_KEY) ?? "").split(" ").map(Number);
    if (!tooOld && version === latest && Date.now() - when < 7 * 864e5) return;
    appUpdate = { url, latest, tooOld };
    liveVersion = String(latest);
    const store = android ? "Google Play" : "the App Store";
    $("update-text").textContent = tooOld
      ? `This Partsong (${SHOWN_VERSION}) is too old for some links and files. Please update it from ${store}.`
      : `Partsong ${shownVersion(liveVersion)} is on ${store} (you have ${SHOWN_VERSION}).`;
    $("update-notes").hidden = true;
    $("update-banner").hidden = false;
    updateTag = `${deviceTag}→${shownVersion(liveVersion)}`;
    countUpdate("offered");
  } catch {} // (couldn't ask: again at the next check)
}
async function checkForUpdate() {
  if (NATIVE) return checkForAppUpdate();
  if (VERSION === "dev" || !navigator.onLine || Date.now() - lastUpdateCheck < 60000) return;
  lastUpdateCheck = Date.now();
  try {
    const html = await (await fetch(`./?check=${Date.now()}`, { cache: "no-store" })).text();
    const live = /app\.js\?v=(\w+)/.exec(html)?.[1];
    if (live && live !== VERSION && ($("update-banner").hidden || live !== liveVersion)) {
      // (Also while the banner is up: a later version since then is named.)
      liveVersion = live;
      $("update-text").textContent = `Partsong ${shownVersion(live)} is ready (you have ${SHOWN_VERSION}).`;
      $("update-notes").hidden = true;
      $("update-banner").hidden = false;
      updateTag = `${deviceTag}→${shownVersion(live)}`;
      countUpdate("offered");
    }
  } catch {}
}
// Update waits (up to 3 s) for GoatCounter's script so the count is sent
// before the reload; a second tap does nothing.
$("update-now").onclick = async (e) => {
  if (appUpdate) {
    countUpdate("now");
    snoozeAppUpdate();
    $("update-banner").hidden = true;
    const a = document.createElement("a"); // (opens the store: native-links.js)
    a.href = appUpdate.url;
    return a.click();
  }
  e.currentTarget.disabled = true;
  for (let i = 0; i < 6 && !window.goatcounter?.count; i++) await new Promise((r) => setTimeout(r, 500));
  countUpdate("now");
  setTimeout(() => location.reload(), 300);
};
$("update-later").onclick = () => {
  countUpdate("later");
  $("update-banner").hidden = true;
  snoozeAppUpdate();
};
// What's new, before updating: the live whats-new.html's releases newer than
// this one (each a <section data-version>), fetched fresh, so it's the new
// version's list, not this one's.
let liveVersion = "";
const versionNumber = (v) => +(/^\d+/.exec(v)?.[0] ?? 0);
$("update-whats-new").onclick = async () => {
  const box = $("update-notes");
  if (!box.hidden) return (box.hidden = true);
  box.hidden = false;
  box.textContent = "Loading…";
  countUpdate("whats-new");
  try {
    const doc = new DOMParser().parseFromString(await (await fetch(`${NATIVE ? "https://partsong.app/" : ""}whats-new.html?check=${Date.now()}`, { cache: "no-store" })).text(), "text/html");
    const from = versionNumber(VERSION), to = versionNumber(liveVersion) || Infinity;
    const news = [...doc.querySelectorAll("section[data-version]")].filter((s) => +s.dataset.version > from && +s.dataset.version <= to && !(NATIVE && s.matches(".web-only")));
    box.replaceChildren(...(news.length ? news.map((s) => document.importNode(s, true)) : [Object.assign(document.createElement("p"), { textContent: "Nothing you'd notice: fixes behind the scenes." })]));
    for (const a of box.querySelectorAll("a")) {
      a.target = "_blank";
      if (NATIVE) a.href = new URL(a.getAttribute("href"), "https://partsong.app/").href;
    }
  } catch {
    box.textContent = NATIVE ? "Couldn't fetch the list. It's at partsong.app/whats-new.html." : "Couldn't fetch the list. It's on the What's new page in Help.";
  }
};
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && checkForUpdate());
setInterval(checkForUpdate, 30 * 60000);
setTimeout(checkForUpdate, 10000);

// ---------- install prompt ----------

const INSTALL_SNOOZE_KEY = "partsong.install.snoozed";
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const snoozed = () => {
  try {
    return Date.now() - Number(localStorage.getItem(INSTALL_SNOOZE_KEY) || 0) < 30 * 864e5;
  } catch {
    return false;
  }
};
// The app counts its own installs: its first opening on this phone, and its
// first under each new build (an update).
// (Once the page's script has run through: counting isn't ready before that,
// and the first try at this, in build 44, failed without a word.)
if (NATIVE) {
  setTimeout(() => {
    const had = localStorage.getItem("partsong.appBuild");
    if (had === VERSION) return;
    track(`${had ? "update" : "install"} (${deviceKind} ${SHOWN_VERSION})`);
    localStorage.setItem("partsong.appBuild", VERSION);
  }, 0);
}
// Where the apps are, once they're listed (scripts/stores.mjs fills this in on a built site).
const STORES = { play: "", appStore: "", appStoreLinks: false };
// On a phone, only that phone's app is offered.
for (const link of document.querySelectorAll(".get-app [data-for]")) {
  const phone = deviceKind === "Android" ? "Android" : deviceKind === "iPhone" || deviceKind === "iPad" ? "iPhone" : "";
  link.hidden = !!phone && link.dataset.for !== phone;
}
// ---------- on a phone's (or iPad's) browser: the app ----------
// With Partsong in the phone's store, a newcomer in the browser (no scores,
// not the home-screen web app) gets sound first: a sample with their part
// louder, then the app as the main button and the browser underneath
// (firstScreen). Anyone using Partsong in the browser there is offered the app
// once: after a good read, with a shared score, or on the home screen
// (renderAppOffer). "Not now" ends it. Taking it opens the store; back in the
// browser, their scores go to the app by a sealed link (backupLink), handed to
// it (handOver): on Android by an intent, on an iPhone or iPad by the app's own
// partsong: address (Info.ios.plist). Nothing is moved: the browser keeps its
// copy. Android has this with the Play listing (stores.json play), the iPhone
// and iPad once the App Store has an app that takes partsong.app links and
// partsong://open (stores.json appStoreLinksFrom, scripts/stores.mjs): the
// listing alone (appStoreId) shows only the badge.
const PHONE = NATIVE ? "" : deviceKind === "Android" ? "Android" : deviceKind === "iPhone" || deviceKind === "iPad" ? "iPhone" : "";
const STORE = PHONE === "Android" && STORES.play ? { url: STORES.play, badge: "store-google-play.png", w: 155, h: 60, name: "Google Play", alt: "Get it on Google Play" }
  : PHONE === "iPhone" && STORES.appStoreLinks ? { url: `https://apps.apple.com/app/id${STORES.appStore}`, badge: "store-app-store.svg", w: 135, h: 45, name: "the App Store", alt: "Download on the App Store" }
  : null;
const PHONE_WEB = !!STORE; // (a phone's browser, with its app in the store)
const USE_WEB_KEY = "partsong.useWeb", OFFER_KEY = "partsong.appOffer"; // offer: "" | taken | declined | handed
const saved = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let offerAfterRead = false, offerAfterShare = false;
function firstScreen(n) {
  const on = PHONE_WEB && n === 0 && !installed() && !saved(USE_WEB_KEY);
  $("home").classList.toggle("app-first-on", on);
  $("app-first").hidden = !on;
  if (on && !firstScreen.counted) {
    firstScreen.counted = true;
    track(`first-screen: app first (${PHONE})`);
  }
}
$("app-first-store").href = STORE?.url || "#";
if (STORE) Object.assign($("app-first-store").querySelector("img"), { src: STORE.badge, alt: STORE.alt, width: STORE.w * 1.5, height: STORE.h * 1.5 });
$("app-first-store").onclick = () => track(`first-screen: store (${PHONE})`);
$("app-first-web").onclick = () => {
  save(USE_WEB_KEY, "1");
  track(`first-screen: the browser (${PHONE})`);
  firstScreen(0);
};
// The sample, already read (made from samples/tallis-if-ye-love-me.pdf by
// reading it in Partsong and saving it as Share does): opened and played at
// once, with nothing to read first.
async function hearSample(e) {
  track("sample: heard");
  firstStep("sample heard");
  const b = e.currentTarget;
  b.disabled = true;
  try {
    const blob = await (await fetch("samples/tallis-if-ye-love-me.partsong.pdf")).blob();
    const entry = await readScoreFile(new File([blob], "If ye love me (sample).pdf", { type: "application/pdf" }));
    if (!entry?.pages?.length) throw new Error("it didn't open");
    const here = await db.get(entry.id).catch(() => null);
    if (here) openScore(here);
    else {
      entry.title = "If ye love me (sample)";
      entry.sample = true; // (not the singer's own: not offered to bring to the app, not counted)
      await db.put(await asNewScore(entry));
      openScore(entry);
    }
    if (!player?.playing) $("play").click();
    // (Started this long after the tap, a browser may keep the sound off: then Play, to tap.)
    setTimeout(() => player?.playing && player.ctx?.state !== "running" && $("play").click(), 1500);
  } catch (err) {
    showNotice(`Couldn't open the sample: ${err.message}. Check your connection and try again.`);
  } finally {
    b.disabled = false;
  }
}
for (const b of document.querySelectorAll(".hear-sample")) b.onclick = hearSample;
// The card: where is "home" (n: scores that can go) or "practice" (after a read or a shared score).
function renderAppOffer(where, n = 0) {
  const el = $(`app-offer-${where}`);
  if (el.dataset.busy) return; // (getting the scores ready, or Ready: left as it is)
  el.hidden = true;
  if (!PHONE_WEB) return;
  const state = saved(OFFER_KEY);
  if (where === "home") {
    if (!n || state === "declined" || state === "handed") return;
    return offerCard(el, state === "taken" ? "installed" : "offer", n, where);
  }
  if (state) return;
  if (offerAfterShare) return offerCard(el, "share", 0, where);
  if (offerAfterRead) return offerCard(el, "offer", 0, where);
}
function offerCard(el, kind, n, where) {
  const scores = n === 1 ? "your score" : n ? `your ${n} scores` : "your scores";
  const words = {
    offer: ["Partsong is also an app now", `It reads faster, and keeps reading while you use other apps. ${scores[0].toUpperCase()}${scores.slice(1)} can come with you.`, "Get the app", "Not now"],
    share: ["Keep it in the app too", "Get the free app, then tap your link again, and the score opens there.", "Get the free app", "Not now"],
    installed: ["Installed Partsong?", `Bring ${scores} to the app, with ${n === 1 ? "its" : "their"} marks and settings. ${n === 1 ? "It stays" : "They stay"} here too.`, `Bring ${n === 1 ? "it" : "them"} to the app`, "I didn't install it"],
  }[kind];
  el.innerHTML = `<h3></h3><p></p><div class="actions"></div>`;
  el.querySelector("h3").textContent = words[0];
  el.querySelector("p").textContent = words[1];
  const go = Object.assign(document.createElement(kind === "installed" ? "button" : "a"), { className: kind === "installed" ? "button primary" : "store-badge" });
  if (kind === "installed") go.textContent = words[2];
  else go.innerHTML = `<img src="${STORE.badge}" alt="${words[2]} on ${STORE.name}" width="${STORE.w}" height="${STORE.h}">`; // (the store's own badge)
  const no = Object.assign(document.createElement("button"), { textContent: words[3] });
  el.querySelector(".actions").append(go, no);
  if (kind === "installed") go.onclick = () => (go.disabled = true) && handOver(el);
  else {
    Object.assign(go, { href: STORE.url, target: "_blank", rel: "noopener" });
    go.onclick = () => {
      save(OFFER_KEY, "taken");
      track(`app-offer: taken (${kind === "share" ? "shared score" : where === "home" ? "home" : "after a read"})`);
      // (Home: ready for coming back from the store. A score's card: done with.)
      setTimeout(() => (where === "home" ? offerCard(el, "installed", n, where) : (el.hidden = true)), 500);
    };
  }
  no.onclick = () => {
    save(OFFER_KEY, "declined");
    track(`app-offer: ${kind === "installed" ? "not installed" : "declined"}`);
    el.innerHTML = `<p>Fine: Partsong won't ask again. It carries on here as before.</p>`; // (in the card: on a score's screen, home's notice isn't seen)
    setTimeout(() => (el.hidden = true), 4000);
  };
  el.hidden = false;
  if (!offerCard.shown?.has(`${kind} ${where}`)) {
    (offerCard.shown ??= new Set()).add(`${kind} ${where}`);
    track(`app-offer: shown (${kind}${kind === "offer" ? `, ${where}` : ""})`);
  }
}
// Every score read here, sealed into one link (as Copy all your scores makes
// it), then handed to the app: Android opens app.partsong with it, or Play if
// it isn't there. Two taps: the second opens the app (Chrome opens an app only
// from a tap).
async function handOver(el) {
  el.dataset.busy = "1";
  const lib = (await db.list().catch(() => [])).filter(own);
  el.innerHTML = `<h3>Getting your scores ready…</h3><progress max="1" value="0"></progress><p class="muted" aria-live="polite"></p>`;
  const bar = el.querySelector("progress"), say = el.querySelector("p");
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  let made = {};
  try {
    made = await backupLink(lib.map((e) => () => db.get(e.id)), (text, far) => {
      say.textContent = text;
      if (far !== undefined) bar.value = far;
    }, {}, {
      kept: async (e) => (await reusableLink(e))?.split("#s=")[1] ?? null,
      keep: async (e, link) => rememberLink(e.id, { key: await shareKey(e), link, at: Date.now() }),
    });
  } catch (e) {
    made = { why: e.message };
  } finally {
    lock?.release().catch(() => {});
  }
  if (!made.link) {
    track(`app-handover: ${made.tooBig ? "too big" : "failed"}`);
    el.innerHTML = `<h3></h3><p></p><div class="actions"><button class="button primary">Try again</button></div>`;
    el.querySelector("h3").textContent = made.tooBig ? "Too many to bring by link" : "Couldn't get your scores ready";
    el.querySelector("p").textContent = made.tooBig ? "Save a backup file instead (Copy all your scores, below), and open it in the app with Open PDF." : `${made.why ?? "The link service didn't respond"}. Check your connection.`;
    el.querySelector("button").onclick = () => handOver(el);
    if (made.tooBig) el.querySelector(".actions").hidden = true;
    delete el.dataset.busy;
    return;
  }
  const fragment = made.link.split("#")[1];
  const fallback = new URL(STORE.url, location.href).href;
  // (Android: the app by its package, else the store. iPhone: the app's own address, which only
  // it takes; Safari asks first. A partsong.app link wouldn't do: tapped in partsong.app's own
  // page, Safari opens it there.)
  const intent = PHONE === "iPhone" ? `partsong://open#${fragment}` : `intent://${new URL(LINK_BASE).host}/#${fragment}#Intent;scheme=https;package=app.partsong;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
  el.innerHTML = `<h3>Ready</h3><p>Open the app, and it asks to add ${lib.length === 1 ? "your score" : `your ${lib.length} scores`}.</p><div class="actions"><a class="button primary">Open Partsong</a></div>`;
  const a = el.querySelector("a");
  a.href = intent;
  // (Tapped: not offered again on a later visit; the card stays for this one, in case the
  // app didn't open. Copy all your scores, below, is the other way.)
  const opened = () => {
    save(OFFER_KEY, "handed");
    track("app-handover: opened");
  };
  if (PHONE !== "iPhone") return void (a.onclick = opened);
  // (iPhone: with no app to take partsong://, Safari only says the address is invalid; Safari
  // asks first when there is one. So it's done once the page goes out of view: if it hasn't
  // after a few seconds, the card says how to get the app, and still waits a while.)
  a.onclick = () => {
    let done = false;
    const away = () => document.hidden && !done && ((done = true), opened());
    document.addEventListener("visibilitychange", away);
    setTimeout(() => document.removeEventListener("visibilitychange", away), 60000);
    setTimeout(() => {
      if (done || el.querySelector(".not-opened")) return;
      track("app-handover: didn't open (iPhone)");
      const p = Object.assign(document.createElement("p"), { className: "not-opened", textContent: "Partsong didn't open? Get it from the App Store first, then come back here and tap Open Partsong again." });
      const get = Object.assign(document.createElement("a"), { className: "store-badge", href: STORE.url, target: "_blank", rel: "noopener" });
      get.innerHTML = `<img src="${STORE.badge}" alt="Get Partsong on ${STORE.name}" width="${STORE.w}" height="${STORE.h}">`;
      el.querySelector(".actions").before(p);
      el.querySelector(".actions").append(get);
    }, 4000);
  };
}
// Back from the store: the card says what's next.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !PHONE_WEB) return;
  if (saved(OFFER_KEY) !== "taken") return;
  $("app-offer-practice").hidden = true;
  if (!$("home").hidden) db.list().then((lib) => renderAppOffer("home", lib.filter(own).length), () => {});
});

let installPrompt = null;
function showInstallCard() {
  if (installed() || snoozed()) return;
  if (STORES.play) return; // (not offered now there are apps: the stores' links are, instead)
  $("install-card").hidden = false;
}
// Chrome/Edge (Android, desktop): use the browser's own install prompt.
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  showInstallCard();
});
// Not suggested on iPhone/iPad: a home-screen app there keeps a library
// separate from Safari's, so scores opened from shared files (which open in
// Safari) wouldn't show up in it.
$("install-now").onclick = async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  if (outcome === "accepted") {
    $("install-card").hidden = true;
    track("install");
  }
};
$("install-later").onclick = () => {
  $("install-card").hidden = true;
  try {
    localStorage.setItem(INSTALL_SNOOZE_KEY, String(Date.now()));
  } catch {}
};
addEventListener("appinstalled", () => ($("install-card").hidden = true));

const DELETE_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';

// Swaps a library row for a "are you sure?" check before deleting.
function confirmDelete(li, entry) {
  const box = document.createElement("div");
  box.className = "confirm-delete";
  box.setAttribute("role", "alertdialog");
  box.innerHTML = `<p></p><div class="actions"><button class="danger-solid">Delete</button><button>Cancel</button></div>`;
  box.querySelector("p").textContent = `Delete “${entry.title}”? This can't be undone.`;
  const [yes, no] = box.querySelectorAll("button");
  yes.onclick = async () => {
    await db.remove(entry.id);
    await renderLibrary();
    $("library-status").textContent = `Deleted “${entry.title}”.`;
    clearTimeout(shareScore.timer);
    shareScore.timer = setTimeout(() => ($("library-status").textContent = ""), 4000);
  };
  no.onclick = () => renderLibrary();
  li.replaceChildren(box);
  no.focus();
}

const COPY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';

// Search appears once the library is long enough to need it. Every word typed
// must appear in the title (ignoring case and accents).
const SEARCH_FROM = 6;
const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function filterLibrary() {
  const words = fold($("library-search").value).split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const li of $("library").children) {
    const match = words.every((w) => fold(li.dataset.title ?? "").includes(w));
    li.hidden = !match;
    shown += match;
  }
  $("library-none").hidden = shown > 0 || !$("library").children.length;
}
$("library-search").oninput = filterLibrary;

async function renderLibrary() {
  // A list of rows, not the scores: a row fetches its score when it's tapped.
  let lib = [];
  let listed = false;
  try {
    lib = await db.list(true);
    listed = true;
  } catch (e) {
    $("library-status").textContent = `Couldn't open your scores (${e?.message || e?.name || "storage error"}). Close Partsong and open it again.`;
  }
  // Scores that came back empty from storage (see db.list): counted once a visit.
  if (lib.empty && !renderLibrary.counted) {
    renderLibrary.counted = true;
    track(`library: empty record (${deviceTag})`);
  }
  $("library-search").hidden = lib.length < SEARCH_FROM;
  if (lib.length < SEARCH_FROM) $("library-search").value = "";
  releasePhotos("library");
  $("library-empty").hidden = lib.length > 0;
  $("library-nothing").hidden = lib.length > 0;
  $("intro-more").hidden = lib.length > 0; // the explanation is for newcomers
  $("tap-again").hidden = !NATIVE || lib.length > 0; // (the app, new: a shared score's link opens here once tapped again)
  firstScreen(listed ? lib.length : 1); // (storage failing isn't someone new)
  renderAppOffer("home", lib.filter(own).length);
  $("library").replaceChildren(
    ...lib
      .slice()
      .sort((a, b) => b.created - a.created)
      .map((entry) => {
        const li = document.createElement("li");
        li.dataset.id = entry.id;
        li.dataset.title = entry.title;
        const b = document.createElement("button");
        const n = entry.nPages;
        const done = entry.nDone;
        const marked = entry.nMarked;
        const info = entry.pending
          ? `Reading… ${done} of ${n}`
          : `${n} page${n > 1 ? "s" : ""}${marked ? ` · ${marked} system${marked > 1 ? "s" : ""} marked` : ""}${entry.readSeconds ? ` · read in ${duration(entry.readSeconds)}` : ""}`;
        b.innerHTML = `<span class="thumb"></span><span class="meta"><span class="name"></span><small>${info}</small></span>`;
        b.querySelector(".name").textContent = (entry.locked ? "🔒 " : "") + entry.title;
        if (entry.thumb) {
          const img = document.createElement("img");
          img.alt = "";
          img.src = photoUrl("library", entry.thumb);
          b.querySelector(".thumb").append(img);
        }
        b.onclick = async () => {
          if (entry.pending && reading) return show("scan"); // (being read: not opened again from storage)
          let failed = false;
          const full = await db.get(entry.id).catch(() => ((failed = true), null));
          if (failed) return toast("Couldn't open it just now. Please try again.");
          if (!full) return renderLibrary(); // gone (deleted in another tab)
          full.pending ? resumeScan(full) : openScore(full);
        };
        li.append(b);
        if (!entry.pending) {
          const copy = document.createElement("button");
          copy.className = "share-btn";
          copy.setAttribute("aria-label", `Make a copy of ${entry.title}`);
          copy.title = "Make a copy";
          copy.innerHTML = COPY_ICON;
          copy.onclick = () => copyScore(entry.id);
          const share = document.createElement("button");
          share.className = "share-btn";
          share.setAttribute("aria-label", `Share ${entry.title}`);
          share.title = "Share";
          share.innerHTML = $("share").innerHTML;
          // The same choices as in the score: it opens, at its Share sheet.
          share.onclick = async () => {
            const full = await db.get(entry.id).catch(() => null);
            if (!full) return renderLibrary();
            await openScore(full);
            setPanel(true, true, "share");
          };
          li.append(copy, share);
        } else {
          for (let i = 0; i < 2; i++) li.append(Object.assign(document.createElement("span"), { className: "share-spacer" }));
        }
        const del = document.createElement("button");
        del.className = "share-btn delete-btn";
        del.setAttribute("aria-label", `Delete ${entry.title}`);
        del.title = entry.locked ? "Locked: unlock it to delete" : "Delete";
        del.innerHTML = DELETE_ICON;
        // Locked scores can't be deleted, nor the scan being read right now.
        del.disabled = !!entry.locked || (reading && entry.id === scan.id);
        del.onclick = () => confirmDelete(li, entry);
        li.append(del);
        return li;
      }),
  );
  filterLibrary();
}

// ---------- scanning ----------

// One scan's state, replaced whole when another scan opens: work still running
// for the old one (files being added, a page being turned, a read being saved)
// holds the old object, so it can't touch the new scan.
// pages: { blob, url, from, mp, xml (once read), layout, parts, classes (its systems, once found) },
// and for a saved score's: was (its page number there), first and loaded (its picture and music there)
const newScan = (images = [], xmls = [], id = null, created = null) => ({
  pages: images.map((blob, i) => ({ blob, url: URL.createObjectURL(blob), xml: xmls[i] ?? undefined, was: i, first: blob, loaded: xmls[i] ?? undefined })),
  id,
  created,
  settings: {}, // saved with the scan (the sample's repeats, systems you fixed)
  resumes: 0, // launches that carried this scan on without progress (kept by readScan's save)
  rereading: false, // reading a saved score's photos again: keep the old music until done
  adding: 0, // addFiles calls and pages being turned: Read music waits for every page
  done: false, // read, and being saved or saved
});
let scan = newScan();
let worker;
let workerReady;
const pending = new Map();
const download = new Map();

let readerHeld = false;
const READER_NOT_KEPT = "partsong-reader-not-kept";
// Said once, by a read (see checkRoom in omr-worker.js): cleared when that
// read shows it, not when a reader starts (the scan screen starts one with
// nobody waiting), so reading again downloads. As the page opened: a reader
// held in this visit and then lost (Stop, out of memory) downloads again
// without asking, as the singer is reading now.
let notKept = (() => {
  try {
    return !!localStorage.getItem(READER_NOT_KEPT);
  } catch {
    return false;
  }
})();
function startWorker() {
  if (worker) return;
  worker = NATIVE ? new window.PartsongNativeReader() : new Worker("omr-worker.js", { type: "module" });
  const born = performance.now();
  let up = false;
  let ran = false; // it has said something: its file loaded
  readerHeld = false;
  workerReady = new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      ran = true;
      if (data.type === "progress" && data.stage === "download") {
        download.set(data.name, data);
        const loaded = [...download.values()].reduce((s, d) => s + d.loaded, 0);
        const mb = loaded < 10e6 ? (loaded / 1e6).toFixed(1) : Math.round(loaded / 1e6);
        setEngineStatus(`Downloading music reader (once only): ${mb} / ${Math.round(data.total / 1e6)} MB`);
      } else if (data.type === "progress" && data.stage === "retry") {
        // Why, so a report shows it (a stored piece failing isn't the connection).
        const was = engineStatus.split(" · ")[0];
        setEngineStatus(`${was ? `${was} · ` : ""}Download failed (${data.why}), retrying (${data.attempt})…${inAppBrowser ? IN_APP_TIP : ""}`);
        remember(readerSetup, `Download retry ${data.attempt}: ${data.why}`, 10);
      } else if (data.type === "held") {
        // Models in its memory only: kept for the notes and later reads, and
        // remembered, so the next visit asks before downloading them again.
        readerHeld = true;
        try {
          localStorage.setItem(READER_NOT_KEPT, "1");
        } catch {}
        track(`reader-held (${deviceTag})`);
      } else if (data.type === "refetch") {
        remember(readerSetup, `Model piece ${data.name} #${data.piece} missing; downloading it again`, 10);
        track(`model-refetched (${deviceTag})`);
      } else if (data.type === "ready") {
        up = true;
        setEngineStatus("");
        try {
          if (!readerHeld) {
            localStorage.setItem(READER_FETCHED, "1");
            localStorage.removeItem(READER_NOT_KEPT);
          }
        } catch {}
        resolve();
      } else if (data.type === "tuned") {
        if (data.threads) {
          try {
            localStorage.setItem(TUNED_THREADS, JSON.stringify({ threads: data.threads, gpu: data.gpu, ms: data.ms }));
          } catch {}
        } else if (data.error) {
          remember(readerSetup, `Tuning failed: ${data.error}`.slice(0, 200), 10);
        }
        tuned?.();
      } else if (data.type === "log") {
        console.log("[omr]", data.msg);
        crumb(data.msg);
        if (SETUP_LOG.test(data.msg)) remember(readerSetup, String(data.msg).slice(0, 200), 10);
        else remember(readerLog, String(data.msg).slice(0, 200), 40);
        const m = /Running TrOmr inference on staff image (\d+)/.exec(data.msg);
        if (m) setPageStatus(`reading staff ${Number(m[1]) + 1}`);
        else if (/Found the staffs/.test(data.msg)) setPageStatus("found the staves");
      } else if (data.type === "result" || data.type === "error") {
        const p = pending.get(data.id);
        if (!p) {
          resetWorker();
          return reject(new Error(data.msg));
        }
        pending.delete(data.id);
        data.type === "result" ? p.resolve("xml" in data ? data.xml : data) : p.reject(Object.assign(new Error(data.msg), { seen: data.seen, panic: data.panic, rustStack: data.stack }));
      }
    };
    // A crashed worker (e.g. the phone ran out of memory) fails everything waiting
    // on it; the next attempt starts a fresh one (downloads resume, see worker).
    worker.onerror = (e) => {
      // What stopped it, for the report: one with no message (Linux Chrome,
      // v377) told us nothing.
      const at = e.filename ? ` at ${e.filename.split("/").pop()}:${e.lineno}` : "";
      remember(readerLog, `Reader stopped: ${e.constructor?.name ?? e.type}${e.message ? ` "${e.message}"` : ""}${at}, ${up ? "started" : "not started"}, ${Math.round((performance.now() - born) / 1000)} s after it began`, 40);
      // Nothing said and no message: its file didn't load (an iPad, 29 Dec: four
      // times running). Not memory, and trying again in this page didn't help.
      const unstarted = !ran && !e.message && !NATIVE;
      const err = Object.assign(new Error(e.message || (unstarted ? "the music reader didn't start" : "the music reader stopped (low memory?)")), { unstarted });
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      resetWorker();
      reject(err);
    };
  });
  // A reader that can't start is reported by the read that waits for it
  // (opening the scan screen starts it with nobody waiting: that showed its error raw).
  workerReady.catch(() => {});
  // Low memory: homr-rs's encoder for its memory, plainly (fast) unless ?exact=1.
  worker.postMessage({ type: "init", exact: exactEncoder() || lowMemory, plain: lowMemory && !exactEncoder(), noGpu: lowMemory, lowMemory,
    // Test switch (?strictsimd): the reader build without relaxed SIMD, as Safari has.
    strictSimd: new URLSearchParams(location.search).has("strictsimd"), notKept, noStore: { "": "all", later: "later", vanish: "vanish" }[new URLSearchParams(location.search).get("nostore")] ?? false, ios: iDevice, threads: tunedThreads(), gpu: tunedGpu(), memoryMax: memoryMaxTest() });
}

// Why the reader's file didn't load, for the problem log: what fetching it from
// the page gives (the browser doesn't say), and whether the service worker is
// there. An isolated page refuses a worker sent without its embedder header (sw.js).
// Said by 5 s, or as the page goes (the singer is told to reload it).
async function whyUnstarted() {
  const out = { online: navigator.onLine, controlled: !!navigator.serviceWorker?.controller };
  navigator.serviceWorker?.getRegistration().then((r) => (out.registered = !!r), () => {});
  const asked = (async () => {
    const res = await fetch(`omr-worker.js${VERSION === "dev" ? "" : `?v=${VERSION}`}`);
    Object.assign(out, { status: res.status, type: res.headers.get("content-type"), embedder: res.headers.get("cross-origin-embedder-policy") });
    out.bytes = (await res.blob()).size;
  })().catch((e) => (out.fetch = `${e.name}: ${e.message}`.slice(0, 200)));
  const late = (why) => (out.fetch ??= why);
  await Promise.race([
    asked,
    new Promise((r) => setTimeout(() => r(late("not done in 5 s")), 5000)),
    new Promise((r) => addEventListener("pagehide", () => r(late("not done when the page went")), { once: true })),
  ]);
  return { ...out };
}

// The exact encoder's thread count, measured once on this device (see tune()
// in omr-worker.js). Bump the key when the encoder's threading changes.
const TUNED_THREADS = "partsong-encoder-threads-v3"; // v2: also times the GPU encoder; v3: at most 4 threads
let tuned;
function tunedThreads() {
  try {
    if (new URLSearchParams(location.search).get("tune") === "1" && !tunedThreads.cleared) {
      tunedThreads.cleared = true; // ?tune=1: measure again on this open
      localStorage.removeItem(TUNED_THREADS);
    }
    return JSON.parse(localStorage.getItem(TUNED_THREADS))?.threads;
  } catch {
    return undefined;
  }
}
function tunedGpu() {
  try {
    const t = JSON.parse(localStorage.getItem(TUNED_THREADS));
    return typeof t?.gpu === "boolean" ? t.gpu : undefined;
  } catch {
    return undefined;
  }
}
function tunedResult() {
  try {
    const t = JSON.parse(localStorage.getItem(TUNED_THREADS));
    return t && `${t.gpu ? "GPU" : `${t.threads} threads`} (${Object.entries(t.ms ?? {}).map(([n, ms]) => `${n}: ${ms ?? "unavailable"}${ms == null ? "" : " ms"}`).join(" · ")})`;
  } catch {
    return "";
  }
}
function tuneReader() {
  return new Promise((resolve) => {
    tuned = resolve;
    worker.postMessage({ type: "tune" });
  });
}

// Test switch (?exact=1 / ?exact=0, remembered): homr's encoder in homr-rs,
// bit-exact with native homr but on the CPU, instead of onnxruntime-web.
function exactEncoder() {
  try {
    const q = new URLSearchParams(location.search).get("exact");
    if (q === "1") localStorage.setItem("partsong-exact", "1");
    if (q === "0") localStorage.removeItem("partsong-exact");
    return localStorage.getItem("partsong-exact") === "1";
  } catch {
    return false;
  }
}

// Test switch (localStorage partsong-memory-max, in 64 KB pages): the reader's
// worker is refused shared memory that could grow past it, as an iPhone
// sometimes refuses onnxruntime's 4 GB (see MEMORY_STEPS in omr-worker.js).
function memoryMaxTest() {
  try {
    return +localStorage.getItem("partsong-memory-max") || 0;
  } catch {
    return 0;
  }
}

function resetWorker() {
  worker?.terminate();
  worker = null;
  download.clear();
}

// The music reader's models (157 MB, once) download in the background soon
// after the app opens, so the first scan doesn't wait for them. Not on mobile
// data or data saver where the phone says so (Android Chrome); not on
// iPhone/iPad, which don't say, so the first scan fetches it there; not again
// once done. With the exact encoder, the reader then times it once at several
// thread counts (tune). Afterwards the reader is closed unless a scan is using it.
const READER_FETCHED = "partsong-reader-fetched";
function prefetchReader() {
  if (iDevice) return;
  let fetched = false;
  try {
    fetched = !!localStorage.getItem(READER_FETCHED);
    if (localStorage.getItem(READER_NOT_KEPT)) return; // not downloaded again unasked
  } catch {}
  const needTune = exactEncoder() && self.crossOriginIsolated && !tunedThreads();
  if (fetched && !needTune) return;
  const c = navigator.connection;
  if (!fetched && (c?.saveData || c?.type === "cellular")) return;
  setTimeout(() => {
    if (worker) return; // a scan has started it already
    try {
      if (localStorage.getItem(READER_NOT_KEPT)) return;
    } catch {}
    startWorker();
    const started = worker;
    workerReady.then(
      async () => {
        if (needTune && worker === started) await tuneReader();
        if (worker === started && !reading && $("scan").hidden && !readerHeld) resetWorker();
      },
      () => {},
    );
  }, 3000);
}

let engineStatus = "";
let pageStatus = "";
function setEngineStatus(s) {
  engineStatus = s;
  $("status").textContent = [engineStatus, pageStatus].filter(Boolean).join("\n");
}
const PAGE_SECONDS_KEY = "partsong.pageSeconds"; // what a page took to read, the last time
let pageLabel = "";
function setPageStatus(s) {
  pageStatus = pageLabel ? `${pageLabel}: ${s}` : s;
  setEngineStatus(engineStatus);
}

// The scan being read is saved to the library page by page (pending: true),
// so if Android pauses or kills the tab, reading resumes from the next page.
let reading = false;
let noMusicFails = 0; // "couldn't find music it can read" this visit
let readSeconds = null; // how long the last whole read took


function loadScan(images = [], xmls = [], id = null, created = null, title = "") {
  scan.pages.forEach((p) => URL.revokeObjectURL(p.url));
  scan = newScan(images, xmls, id, created);
  pageStatus = "";
  $("scan-name").value = title;
  renderPages();
  show("scan");
  checkDevice();
  startWorker();
}

$("new-scan").onclick = () => {
  firstStep("scan music");
  if (reading) show("scan");
  else loadScan();
};

// In an app's own browser, the home screen suggests the phone's own browser,
// with the app's usual way there and a Copy link (the whole address, so a
// shared score's link still works pasted into Safari or Chrome).
if (inAppBrowser) {
  const way = { Instagram: "tap ⋯ at the top, then Open in external browser", Facebook: "tap ⋯ at the top, then Open in browser", Messenger: "tap ⋯ at the top, then Open in browser",
    "the Google app": `tap the share button, then Open in ${realBrowser}` }[inAppName] ?? (realBrowser === "Chrome" ? "tap ⋮ at the top, then Open in Chrome" : "");
  $("in-app-text").textContent = `You're in ${inAppName}'s own browser. Partsong works best in ${realBrowser}: music reads faster, and your scores stay in one place.${way ? ` To open it there, ${way}, or copy the link and paste it into ${realBrowser}.` : ` Copy the link and paste it into ${realBrowser}.`}`;
  $("in-app-note").hidden = false;
  track(`in-app-browser (${deviceTag}): ${inAppName}`);
  $("in-app-copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      $("in-app-copied").textContent = `Copied: now open ${realBrowser} and paste it into the address bar.`;
      track("in-app-browser: copied");
    } catch {
      $("in-app-copied").textContent = `Couldn't copy: type partsong.app into ${realBrowser}.`;
    }
  };
}

// Reading on iPhone/iPad is less reliable: Safari there is short of memory,
// so a long score can stop part-way (the read then resumes where it stopped).
// The browser has no WebAssembly SIMD (a processor feature the reader needs):
// on an iPhone or iPad, software older than iOS 16.4; on a computer, usually
// an old processor (before about 2011) or the fast mode switched off (some work
// and school computers), which updating the browser won't fix.
const noSimdText = () =>
  iDevice
    ? `This ${deviceKind === "iPad" ? "iPad" : "iPhone"}'s software is too old to read music (it needs iOS 16.4 or later). Update it in Settings, General, Software Update. If there's no update for it, scan on a computer using Chrome or Edge.`
    : deviceKind === "Android"
      ? "This browser is too old to read music. Update Chrome (or the phone's software), or scan on a computer using Chrome or Edge."
      : "This computer's browser can't run the music reader. Update the browser if you can. If it's already up to date, the computer may be too old (before about 2011) or have the feature switched off (some work and school computers do): try another computer, or scan on a phone.";
const IOS_NOTE = `If reading music doesn't work on this ${/iPhone|iPod/.test(ua) ? "iPhone" : "iPad"}, Partsong also works on a computer.`;
// (a caution about Safari's memory: not for the app, which reads with its own reader)
if (iDevice && !NATIVE) {
  $("device-note").textContent = IOS_NOTE;
  $("device-note").hidden = false;
}

// A quick check, each time the scan screen opens, that this browser can run
// the music reader: WebAssembly SIMD, and the memory onnxruntime reserves
// when it starts (a shared block that can grow to 4 GB; iPhones sometimes
// refuse it, "RangeError: Out of memory", and the reader then asks for less:
// "ok with 1024 MB"; "memory" is none at all). Done in a throwaway worker, closed
// at once so the memory is freed; nothing is downloaded. It warns rather than
// blocks: free memory changes as apps close. Counted by device and version.
const PROBE = `
let r = "ok";
try {
  // wasm-feature-detect's SIMD test module
  if (!WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]))) r = "no SIMD";
} catch { r = "no WebAssembly"; }
if (r === "ok") {
  // As the reader does (MEMORY_STEPS in omr-worker.js): 4 GB to grow into, else less, down to 512 MB.
  r = "memory";
  for (const maximum of [65536, 32768, 16384, 12288, 8192]) {
    try {
      new WebAssembly.Memory({ initial: 256, maximum, shared: true });
      r = maximum === 65536 ? "ok" : "ok with " + maximum / 16 + " MB";
      break;
    } catch (e) {
      if (!(e instanceof RangeError)) { r = "other: " + String(e.message || e).slice(0, 60); break; }
    }
  }
}
postMessage(r);`;
let probeCounted = false;
function checkDevice() {
  let w;
  try {
    w = new Worker(URL.createObjectURL(new Blob([PROBE], { type: "text/javascript" })));
  } catch {
    return;
  }
  const done = (r) => {
    w.terminate();
    if (!probeCounted) {
      probeCounted = true;
      track(`device-check (${deviceTag}): ${r}`);
    }
    const note = $("device-note");
    if (r === "memory") {
      const phone = iDevice || deviceKind === "Android";
      const what = deviceKind === "iPad" ? "iPad" : phone ? "phone" : "computer";
      note.textContent =
        `This ${what} couldn't set aside enough memory for the music reader just now, so reading would probably fail. ` +
        `Close other apps and ${iDevice ? "Safari" : "browser"} tabs${phone ? ` (or restart the ${what})` : ""}, then open Partsong again.` +
        (phone ? " Or scan on a computer using Chrome or Edge." : "");
    } else if (r === "no SIMD") {
      note.textContent = noSimdText();
    } else if (r === "no WebAssembly") {
      note.textContent = "This browser is too old to read music. Update it (or the phone's software), or scan on a computer using Chrome or Edge.";
    } else {
      note.textContent = iDevice && !NATIVE ? IOS_NOTE : "";
    }
    note.hidden = !note.textContent;
  };
  const timer = setTimeout(() => done("no answer"), 3000);
  w.onmessage = (e) => {
    clearTimeout(timer);
    done(e.data);
  };
  w.onerror = () => {
    clearTimeout(timer);
    done("worker failed");
  };
}

// The sample score (samples/tallis-if-ye-love-me.pdf, from CPDL):
// opens the scan screen with its pages added, ready for Read music.
// Anonymous usage counts (GoatCounter, no cookies; see index.html): which
// features get used, never titles or music. Silent if blocked or offline.
// GoatCounter's script loads after the app starts (and not at all if
// blocked): an early count waits up to 15 s for it.
// ---------- the problem log ----------
// What went wrong, sent to the link service's log (relay/index.js, POST /log)
// so a failure can be understood, not only counted: the error and where in
// the code, what was happening, the device, and the music reader's last
// messages. Never a score, its name or a page. The first of each problem in a
// visit, and 20 at most: something failing in a loop sends one. The site and
// both apps send them.
let reportsSent = 0;
const VISIT = crypto.randomUUID().slice(0, 13); // new each time the app opens, kept nowhere: ties a visit's records together
const reported = new Map(); // problem -> times sent
// more: { stage, place (a stack), detail (an object of facts), reader (in place of the reader's log) }
function report(kind, message, more = {}) {
  try {
    // (Tests run on localhost: only to a relay of their own. An app's test
    // run, which isn't counted either, writes them in its own log.)
    let ownRelay = false, testApp = false;
    try {
      ownRelay = !!localStorage.getItem("partsong.relay");
      testApp = NATIVE && localStorage.getItem("skipgc") === "t";
    } catch {} // (a browser that blocks storage: its records are sent all the same)
    if (!ownRelay && !NATIVE && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
    // An error once; a failed or interrupted read up to three times (the second
    // "no music" is the one after the page was turned or retaken).
    const key = `${kind}: ${message}`;
    const times = reported.get(key) ?? 0;
    if (times >= (kind === "error" ? 1 : 3) || reportsSent >= 20) return;
    reported.set(key, times + 1);
    reportsSent++;
    const body = JSON.stringify({
      visit: VISIT,
      kind,
      version: SHOWN_VERSION,
      device: NATIVE ? `${deviceKind} app` : deviceKind,
      browser: ua,
      stage: more.stage ?? screens.find((s) => !$(s).hidden) ?? "",
      message: String(message).slice(0, 2000),
      place: more.place ? String(more.place).slice(0, 2000) : undefined,
      detail: { lowMemory, isolated: self.crossOriginIsolated, cores: navigator.hardwareConcurrency, memoryGB: navigator.deviceMemory, singer: experience(), ...more.detail },
      reader: more.reader ?? readerLog.slice(-20).join("\n"),
    });
    if (testApp && !ownRelay) return window.PartsongNativeReader.note?.(`problem record: ${body}`);
    // (A string body is text/plain: a "simple" request, with no preflight.)
    fetch(relayUrl() + "/log", { method: "POST", body, keepalive: true }).catch(() => {});
  } catch {}
}

// Breadcrumbs: when the phone closes the page mid-read, everything in memory
// goes with it, so the record sent at the next launch couldn't say what the
// reader was doing. While a read runs, its last few messages are kept in the
// phone's storage with the time (and "alive", every 2 s, for when the page
// last ran). A restart's record carries them; they're cleared when a read ends.
const CRUMBS = "partsong-read-crumbs";
let crumbs = null; // { start, alive, lines: [[ms, text], …] } while a read runs
let crumbTimer;
function saveCrumbs() {
  if (!crumbs) return;
  crumbs.alive = Date.now();
  try { localStorage.setItem(CRUMBS, JSON.stringify(crumbs)); } catch {}
}
function crumb(text) {
  if (!crumbs) return;
  crumbs.lines.push([Date.now(), String(text).slice(0, 120)]);
  if (crumbs.lines.length > 8) crumbs.lines.shift();
  saveCrumbs();
}
function startCrumbs(id) {
  crumbs = { id, start: Date.now(), lines: [] }; // id: the scan's, so another scan's restart doesn't take them for its own
  clearInterval(crumbTimer);
  crumbTimer = setInterval(saveCrumbs, 2000);
  saveCrumbs();
}
function endCrumbs() {
  clearInterval(crumbTimer);
  crumbs = null;
  try { localStorage.removeItem(CRUMBS); } catch {}
}
// The last read's, for a restart's record: its messages with their times, how
// long it had run (to the last message), how long it was then quiet with the
// page still running, and how long the page was gone before this launch.
function lastCrumbs(id) {
  try {
    const c = JSON.parse(localStorage.getItem(CRUMBS));
    if (!c?.start || c.id !== id) return null;
    const last = c.lines.at(-1)?.[0] ?? c.start;
    const secs = (ms) => Math.round(ms / 1000);
    return {
      reader: c.lines.map(([t, text]) => `${new Date(t).toISOString().slice(11, 19)} ${text}`).join("\n"),
      detail: { ranSecs: secs(last - c.start), quietSecs: secs(c.alive - last), goneSecs: secs(Date.now() - c.alive) },
    };
  } catch {
    return null;
  }
}

function track(name, title = name, tries = 30) {
  if (tries === 30) noteAction(name);
  // (the apps' counts beside the site's, told apart: "app: read ...")
  if (NATIVE && !name.startsWith("app: ")) {
    name = `app: ${name}`;
    title = name;
  }
  try {
    if (window.goatcounter?.count) return window.goatcounter.count({ path: name, title, event: true });
  } catch {
    return;
  }
  if (tries > 0) setTimeout(() => track(name, title, tries - 1), 500);
}

// Whether people come back: once a day, on opening, how many different days
// this device has used Partsong, how long since its first, and how many
// scores it holds, each in broad groups. And once a week, a device that has
// been used on three or more days counts itself as a regular, with nothing
// else: how many people use Partsong regularly, which the daily counts can't
// say (they count device-days). The counts stay on the device; no id is sent,
// so nothing links one device's counts together.
const USE_DAYS = "partsong-use-days"; // { first, last, days, week: the Monday of the week it counted itself regular }
const weekOf = (date) => { // the Monday of date's (local) week, YYYY-MM-DD
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toLocaleDateString("en-CA");
};
const group = (n, edges, from = 0) => {
  for (const [i, e] of edges.entries()) {
    if (n < e) {
      const lo = i ? edges[i - 1] : from;
      return e - lo === 1 ? String(lo) : `${lo}–${e - 1}`;
    }
  }
  return `${edges.at(-1)}+`;
};
async function countReturn() {
  try {
    const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
    const was = JSON.parse(localStorage.getItem(USE_DAYS) || "null");
    if (was?.last === today) return;
    const days = (was?.days ?? 0) + 1;
    const regular = days >= 3 && was?.week !== weekOf(today); // the first open of the week, once it's a regular
    const use = { first: was?.first ?? today, last: today, days, week: was?.week };
    localStorage.setItem(USE_DAYS, JSON.stringify(use));
    const since = Math.round((Date.parse(today) - Date.parse(use.first)) / 864e5);
    const scores = (await db.list().catch(() => [])).filter((e) => !e.pending).length;
    track(`use: day ${group(use.days, [2, 3, 4, 6, 11, 21, 51], 1)}`);
    track(`use: first ${since === 0 ? "today" : since < 7 ? "1–6 days ago" : since < 28 ? "1–4 weeks ago" : since < 91 ? "1–3 months ago" : "3+ months ago"}`);
    track(`library: ${group(scores, [1, 2, 3, 4, 6, 11, 21, 51])} scores`);
    // The week is noted only once the count has been handed to GoatCounter: if its
    // script never loaded, or the page closed first, the next open tries again.
    if (regular && (await trackSent("use: regular this week"))) localStorage.setItem(USE_DAYS, JSON.stringify({ ...use, week: weekOf(today) }));
  } catch {}
}
// A new device's first day, step by step until its first score is read, each
// once a visit: most new devices leave without a score, and this shows where
// ("first-day (iPhone): scan music", "camera opened", "photo taken"...).
const firstSteps = new Set();
function firstStep(step) {
  if (firstSteps.has(step)) return;
  try {
    if (JSON.parse(localStorage.getItem(USE_DAYS) || "null")?.days !== 1 || +(localStorage.getItem(READS) || 0) > 0) return;
  } catch {
    return;
  }
  firstSteps.add(step);
  track(`first-day (${deviceKind}): ${step}`);
  if (step.startsWith("shared ")) try { localStorage.setItem(CAME_BY_SHARE, "1"); } catch {}
}
// Is Partsong spreading to new choirs, or round the same few? A device's first
// share of a score is counted once, by how the device came: by a share sent to
// it on its first day, or on its own (search, AI, word of mouth). Devices from
// before this was counted (1 Dec 2026) are counted apart, as how they came isn't known.
const CAME_BY_SHARE = "partsong-came-by-share";
const SHARED_ONCE = "partsong-shared-once";
function firstShare() {
  try {
    if (localStorage.getItem(SHARED_ONCE)) return;
    localStorage.setItem(SHARED_ONCE, "1");
    const first = JSON.parse(localStorage.getItem(USE_DAYS) || "null")?.first ?? "";
    const how = first < "2026-12-01" ? "device from before" : localStorage.getItem(CAME_BY_SHARE) ? "came by a share" : "came on its own";
    track(`first-share: ${how}`);
  } catch {}
}
// Like track, but says whether the count was handed over (false after about 15 s without GoatCounter's script).
async function trackSent(name, tries = 30) {
  noteAction(name);
  if (NATIVE) name = `app: ${name}`;
  for (let i = 0; i <= tries; i++) {
    try {
      if (window.goatcounter?.count) return (window.goatcounter.count({ path: name, title: name, event: true }), true);
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// Each new score read (not the sample, not a reading again) counted with how
// many this device has read and on which of its days of use, to see whether
// people come back to read another: "read-ok: score 2, day 2–3". The tally
// starts with this count, so scores read before it aren't in it.
const READS = "partsong-reads";
function countRead() {
  try {
    const n = +(localStorage.getItem(READS) || 0) + 1;
    localStorage.setItem(READS, n);
    const days = JSON.parse(localStorage.getItem(USE_DAYS) || "null")?.days ?? 1;
    track(`read-ok: score ${group(n, [2, 3, 4, 6, 11], 1)}, day ${group(days, [2, 3, 4, 6, 11, 21, 51], 1)}`);
  } catch {}
}

// Each read's outcome counted again by who the singer is, to see whether failures
// fall on new singers or on ones who have already used Partsong: "experienced" once
// this device has read a score of its own and pressed play (both stored), "new"
// before, e.g. "read-outcome (new): restarted". Not the sample or a reading again.
// One read can count more than once: "restarted" and "out of memory" are steps on the
// way; ok, failed, no music and gave up end it (rates: ended badly / all ended).
// (Plays before 27 Nov weren't stored: a device that played then counts as new until
// it plays again.)
const PLAYED = "partsong-played";
function experience() {
  try { return +(localStorage.getItem(READS) || 0) > 0 && localStorage.getItem(PLAYED) === "1" ? "experienced" : "new"; } catch { return "new"; }
}
const countOutcome = (outcome) => track(`read-outcome (${experience()}): ${outcome}`);
// How many pages a read had, by how it ended and the kind of device (not the
// version, so it adds up over releases), to find how many pages a device can
// read: "read-pages (Android): ok, 9–12 pages". Not the sample (always 3).
const countPages = (outcome, n, low = lowMemory) => {
  if (!(n > 0)) return;
  const g = group(n, [2, 3, 4, 6, 9, 13, 17, 21, 31], 1);
  track(`read-pages (${deviceKind}${low ? ", low memory" : ""}): ${outcome}, ${g} page${g === "1" ? "" : "s"}`);
};

// A scan with no music found ("couldn't find music it can read"): is it really
// not music, or music the reader missed? Counted with where the page came
// from, its size, how many systems were found (none: no staves at all), and
// how many scores this device has read before (0: it never has); systems are
// those found when the systems were checked (0: none, though the reader may
// still find staves), e.g.
// "read-no-music (iPhone v292): camera, 12 MP, 0 systems, reads before 0".
// Never the picture: Send it to us lets the singer send it by email.
// e.seen: how much of the page the reader took for staff lines and noteheads
// (see seen() in omr-worker.js). Sheet music is a few per cent staff lines: none
// seen is a page that isn't music, or is too faint or sideways; plenty seen
// and no staves made is the reader's own miss.
const share = (pct) => (pct == null ? "?" : pct < 0.05 ? "0" : pct < 1 ? pct.toFixed(1) : String(Math.round(pct)));
function countNoMusic(p, e) {
  try {
    // Sent at once: v293 decoded the photo again first to get its size, and
    // the count never arrived from a phone.
    const systems = /No staffs/.test(e.message) ? 0 : (p?.layout?.length ?? 0);
    const before = group(+(localStorage.getItem(READS) || 0), [1, 2, 3, 6]);
    track(`read-no-music (${deviceTag}): ${p?.from ?? "saved"}, ${p?.mp ?? "?"} MP ${p?.shape ?? "?"}, ${systems} systems, staff lines ${share(e.seen?.staff)}%, noteheads ${share(e.seen?.heads)}%, reads before ${before}`);
  } catch {}
}

// Why a reading failed, short enough to count: the error's last line,
// without file paths, and with
// numbers as N so the same failure counts together. Never the score or photo.
function failureReason(e) {
  if (/SIMD unsupported/i.test(String(e?.message ?? e))) return "no SIMD"; // not the module's function name
  const last = String(e?.message ?? e).trim().split("\n").at(-1) || e?.name || "unknown";
  return (
    last
      .replace(/^(Uncaught )?(Exception|Error): /, "")
      .replace(/^no available backend found\. ERR: /, "")
      .replace(/(\/[\w.-]+)+/g, "…")
      .replace(/\d+(\.\d+)?/g, "N")
      .slice(0, 80) || "unknown"
  );
}

async function trySample() {
  track("sample");
  if (reading) return show("scan");
  loadScan();
  $("scan-name").value = "If ye love me (sample)";
  // The reader misses the forward repeat at the start of bar 14.
  scan.settings = { repeats: { 26: 14 }, sample: true };
  setPageStatus("Opening the sample…");
  const mine = scan;
  try {
    const blob = await (await fetch("samples/tallis-if-ye-love-me.pdf")).blob();
    if (mine !== scan) return; // another scan was opened meanwhile
    if (await addFiles([new File([blob], "If ye love me (sample).pdf", { type: "application/pdf" })])) setPageStatus("Tap Read music to read the sample.");
  } catch (e) {
    if (mine === scan) setPageStatus(`Couldn't open the sample: ${e.message}`);
  }
}
for (const b of document.querySelectorAll(".try-sample")) b.onclick = trySample;

function resumeScan(entry) {
  if (reading) return show("scan");
  loadScan(entry.images, entry.pages, entry.id, entry.created, entry.title);
  // Settings made before reading (the sample's repeats, systems you fixed) go on with it.
  const { id: _id, created: _c, title: _t, images: _i, pages: _p, pending: _pe, stopped: _s, resumes: _r, found, ...settings } = entry;
  scan.settings = settings;
  found?.forEach((f, i) => {
    if (!f || !scan.pages[i]) return;
    scan.pages[i].layout = f.systems;
    scan.pages[i].parts = f.parts;
    scan.pages[i].classes = f.classes;
  });
  scan.resumes = entry.resumes ?? 0;
  readScan();
}

// The reader uses several threads only in a cross-origin isolated page, and
// on GitHub Pages only the service worker can make one, for pages loaded after
// it took over: so a first visit would read on one thread. Reload once (the
// saved scan carries on below), when a reload would make the difference.
const THREADS_RELOAD = "partsong-threads-reload";
function reloadForThreads() {
  try {
    // Computers only: phones close the tab when reading runs short of memory
    // (more threads use more), and a reload would cut a download short.
    if (iDevice || deviceKind === "Android" || self.crossOriginIsolated || !navigator.serviceWorker?.controller || (navigator.hardwareConcurrency || 1) < 2) return false;
    if (sessionStorage.getItem(THREADS_RELOAD)) return false; // tried in this tab
    sessionStorage.setItem(THREADS_RELOAD, `scan:${scan.id}`);
  } catch {
    return false;
  }
  location.reload();
  return true;
}

// On launch, carry on with a scan that was interrupted, unless it has already
// been resumed twice without progress (e.g. the phone keeps running out of memory).
// Counted, by kind of device: the page itself can't report being killed.
// Taken at startup, whichever way the launch goes, so a later reload in this
// tab (e.g. Update) doesn't take it for this one.
const reloadedScan = (() => {
  try {
    const v = sessionStorage.getItem(THREADS_RELOAD);
    if (!v?.startsWith("scan:")) return null;
    sessionStorage.setItem(THREADS_RELOAD, "done");
    return v.slice(5);
  } catch {
    return null;
  }
})();
// After the phone has closed the page during a read, the rest of this
// session's reading (and, stored, later ones: below) uses less memory: homr-rs's own encoder on the CPU in
// place of onnxruntime's, and no WebGPU. iPhone simulator, one photo page,
// the page closed at 820 MB as iOS would: read at the second attempt in 3
// runs of 3 (about 30 s; peak about 715 MB), where the usual reader was
// closed every time and never finished.
// Test switch (?lowmem): read in low memory from the start, as after a closed page;
// ?lowmem=0 forgets a stored low memory (for help with a device that reads slowly).
// A device that has run out of memory once keeps reading this way (stored), instead of
// trying the usual reader and being closed each time: a phone that was closed in the usual
// reader on one read is closed on the next.
const LOW_MEMORY_KEY = "partsong-low-memory";
// Unless the usual reader has finished a read on this device: then a closed page was
// probably the person switching apps, and the next read tries the usual reader again.
const USUAL_OK_KEY = "partsong-usual-reader-ok";
function rememberLowMemory() { try { if (localStorage.getItem(USUAL_OK_KEY) !== "1") localStorage.setItem(LOW_MEMORY_KEY, "1"); } catch {} }
const lowmemSwitch = new URLSearchParams(location.search).get("lowmem");
let lowMemory = (lowmemSwitch != null && lowmemSwitch !== "0") || (() => { try { if (lowmemSwitch === "0") localStorage.removeItem(LOW_MEMORY_KEY); return localStorage.getItem(LOW_MEMORY_KEY) === "1"; } catch { return false; } })();
async function resumeUnfinished() {
  // The list, then only the scan to carry on with: this runs just after a
  // phone has closed the page for using too much memory.
  const all = await db.list().catch(() => []);
  const full = async (row) => (row && (await db.get(row.id).catch(() => null))) || null;
  // After the reload for threads: the scan that was tapped, not counted as a restart.
  const tapped = await full(reloadedScan && all.find((e) => e.id === reloadedScan && e.pending));
  if (tapped) {
    track(`read-reloaded-for-threads (${deviceTag}): ${self.crossOriginIsolated ? "isolated" : "still not isolated"}`);
    return resumeScan(tapped);
  }
  const entry = await full(all.find((e) => e.pending && !e.stopped));
  const resumes = entry?.resumes ?? 0;
  if (!entry || entry.stopped || resumes > 2) return; // (stopped: its progress says, which the list may not have had)
  await db.progress(entry.id, { resumes: resumes + 1 }).then((kept) => kept || db.update(entry.id, { resumes: resumes + 1 }, () => true)).catch(() => {});
  // Where it was: a page's progress resets the count, so a give-up is one page killed three times.
  const n = entry.images?.length ?? 0;
  let hidden = null;
  try { hidden = localStorage.getItem(READ_HIDDEN) === "1"; } catch {}
  const where = entry.systemsChecked ? `page ${Math.min((entry.pages?.filter(Boolean).length ?? 0) + 1, n)} of ${n}` : `finding systems, ${n} page${n === 1 ? "" : "s"}`;
  const at = `${where}, ${hidden ? "in the background" : "on screen"}`;
  const before = lastCrumbs(entry.id);
  // Carried on in low memory, as memory is the likely reason a phone closed
  // the page. Not a computer whose tab was in the background: browsers put
  // idle background tabs to sleep to save memory (Chrome's Memory Saver), which
  // says nothing about this page's (problem log, 21 Nov: both Windows restarts
  // were that, one while waiting on the check screen, and then read slowly).
  // (Only the first time: a tab that goes twice may be short of memory after all.)
  const slowly = !(hidden && resumes === 0 && !iDevice && deviceKind !== "Android");
  if (hidden && (resumes === 2 || !(NATIVE && iDevice))) stayOpen(resumes === 2 ? "gave up" : "restarted"); // (the iPhone app may have read on meanwhile)
  // Why Android closed the app (memory, swiped away, updated...), as it says: secsAgo beside goneSecs tells whether it was this time.
  const closed = NATIVE ? await window.PartsongNativeReader.lastExit?.() : null;
  report(resumes === 2 ? "read-gave-up" : "read-restarted", at, { stage: where, reader: before?.reader, detail: { resumes, pages: n, background: hidden, carriesOnSlowly: slowly, ...before?.detail, ...(closed && { closed }) } });
  // (Gave up: its last try was in low memory, as each restart carries on in it.)
  if (resumes === 2) { if (!entry.sample) { countOutcome("gave up"); countPages("gave up", n, true); } return track(`read-gave-up (${deviceTag}): ${at}`); } // once
  if (!entry.sample) countOutcome("restarted");
  track(`read-restarted (${deviceTag}): ${at}`);
  lowMemory ||= slowly; // a stored low memory stays on
  if (slowly && iDevice) rememberLowMemory(); // a closed page on an iPhone or iPad is memory
  if (worker) resetWorker(); // started without it (prefetch)
  resumeScan({ ...entry, resumes: resumes + 1 }); // as just saved: readScan's save keeps it
}

// Each page's systems and segmentation as found, kept with an unfinished
// scan so that a read carried on after the app was closed starts where it
// stopped (finding systems for a long score takes a while, and a phone may
// close the app more than once on the way).
const foundLayouts = (s) => s.pages.map((p) => (p.layout ? { systems: p.layout, parts: p.parts, classes: p.classes ?? null } : null));

// Saves how far a read has got. Not the photos, unless they have changed since
// they were last saved (a double page split, a page left out), or the scan has
// been saved by another tab: then all of it together, and nothing more till
// that has worked, or music would be put with the wrong photos when the scan
// is next opened. Storage that doesn't answer holds the read up a minute at most.
async function saveProgress(s, changes) {
  if (!s.id || s.rereading) return;
  let late, givenUp = false;
  const { systemHints, systemsChecked } = s.settings;
  changes = { ...(systemHints ? { systemHints } : {}), ...(systemsChecked ? { systemsChecked } : {}), ...changes };
  const save = async () => {
    if (!s.photosChanged && (await db.progress(s.id, changes))) return;
    s.photosChanged = true;
    await db.update(s.id, { images: s.pages.map((p) => p.blob), drawings: s.pages.map((p) => p.drawing ?? null), fromPdf: s.pages.map(isFromPdf), pages: s.pages.map((p) => p.xml ?? null), found: foundLayouts(s), ...changes }, () => !givenUp);
  };
  try {
    await Promise.race([
      save(),
      new Promise((_, reject) => {
        late = setTimeout(() => {
          givenUp = true;
          db.reopen();
          reject(new Error("storage didn't answer"));
        }, 60000);
      }),
    ]);
    s.photosChanged = false;
  } catch {}
  clearTimeout(late);
}

// Whether a page was drawn from a PDF: null for a page saved before this was.
const isFromPdf = (p) => (p.from ? p.from === "PDF" : p.fromPdf ?? null);
function scanEntry(s, pending) {
  return {
    id: s.id,
    title: $("scan-name").value.trim() || `Scan ${new Date().toLocaleDateString()}`,
    created: s.created,
    images: s.pages.map((p) => p.blob),
    pages: s.pages.map((p) => p.xml ?? null),
    pending,
    resumes: s.resumes,
    ...s.settings,
    ...(pending ? { found: foundLayouts(s) } : {}),
    // (Back in settings when loaded, and onto the pages when read: readScan.)
    fromPdf: s.pages.map(isFromPdf),
    ...(s.pages.some((p) => p.drawing) ? { drawings: s.pages.map((p) => p.drawing ?? null) } : {}),
  };
}

$("discard-scan").onclick = async () => {
  if (reading) return;
  if (scan.rereading) return goHome(); // the score is still saved as it was
  if (scan.id) await db.remove(scan.id).catch(() => {});
  loadScan();
  goHome();
};

// Keeps the screen on while reading; the lock lapses when the app is hidden,
// so it's taken again on return. Whether the app is hidden is noted too, so a
// restart can say if the phone closed it in the background (left for another
// app) or on screen (out of memory). Synchronous: a hidden page can be closed
// at any moment.
const READ_HIDDEN = "partsong-read-hidden";
// Reading stops when the singer leaves the app (Android, 1 Dec: a new singer
// left three times, 2 s into each read, and it gave up): say so when they come
// back, once a visit. why: back (still reading), restarted, gave up.
// (The Android app reads on out of sight: native/app, its ReadingService. The
// iPhone app does when iOS lets it, from iOS 26, which it says as a read begins.)
let iosReadsOn = false;
const readsOnHidden = () => NATIVE && (deviceKind === "Android" || iosReadsOn);
async function watchReadsOn() {
  while (reading) {
    const on = !!(await window.PartsongNativeReader.readsOn()) && allHanded;
    if (!reading) break;
    iosReadsOn = on;
    $("check-keep").hidden = on || !$("check-done").hidden; // (found: the singer has them to check)
    if (!$("read-step").hidden) {
      $("read-hint").hidden = on;
      readAway(true);
    } else if (findingUnchecked) $("read-hint").hidden = on; // (finding systems, no check open)
    await new Promise((r) => setTimeout(r, 1000));
  }
  iosReadsOn = false;
}
// There, while it reads: that the singer can leave, and the offer of a notice
// when the score is ready (Android asks them to allow notices on that tap).
async function readAway(show) {
  $("read-away").hidden = !show || !readsOnHidden();
  if ($("read-away").hidden) return;
  if (iDevice) return void ($("read-away-ask").hidden = true); // (iOS shows the read itself, and when it's done)
  const allowed = !!(await window.PartsongNativeReader.notices?.(false));
  $("read-away-ask").hidden = allowed;
  $("read-away-text").textContent = "You can use other apps while Partsong reads." + (allowed ? " You'll get a notification when your score is ready." : askedToNotify > 1 ? " If your phone doesn't ask, allow notifications for Partsong in its settings." : "");
}
// (After two refusals Android asks no more, and the page can't tell: from the
// second tap, where to allow it instead.)
let askedToNotify = 0;
$("read-away-ask").onclick = async () => {
  askedToNotify++;
  await window.PartsongNativeReader.notices?.(true);
  for (let i = 0; i < 60 && !$("read-away").hidden && !$("read-away-ask").hidden; i++) {
    await new Promise((r) => setTimeout(r, 500));
    await readAway(true);
  }
};
function stayOpen(why) {
  if (stayOpen.shown || (why === "back" && readsOnHidden())) return;
  stayOpen.shown = true;
  track(`stay-open (${deviceTag}): ${why}`);
  const phone = iDevice || deviceKind === "Android";
  const what = deviceKind === "iPad" ? "iPad" : phone ? "phone" : "browser";
  const away = phone ? "another app" : "another tab or app";
  $("stay-open-text").textContent =
    why === "gave up"
      ? `Reading your music stopped because your ${what} closed Partsong while you were in ${away}. Tap the score to read it again, and stay on this screen until it's done.`
      : `Partsong only reads your music while it's on screen. If you switch to ${away}, your ${what} may close it and the reading starts again. Please stay on this screen until it's done.`;
  closeZoom(false); // (above this)
  stayOpen.from = document.activeElement;
  $("stay-open").hidden = false;
  $("stay-open-ok").focus();
}
$("stay-open-ok").onclick = () => {
  $("stay-open").hidden = true;
  stayOpen.from?.focus?.();
};
const noteHidden = () => {
  try {
    if (document.visibilityState === "visible") localStorage.removeItem(READ_HIDDEN);
    else localStorage.setItem(READ_HIDDEN, "1");
  } catch {}
};
function keepAwake() {
  let lock = null;
  let left = false;
  const acquire = async () => {
    noteHidden();
    if (document.visibilityState !== "visible") left = true;
    else if (left && (iDevice || deviceKind === "Android") && $("systems-check").hidden) stayOpen("back"); // (a computer's tab reads on; the check screen is waiting for the singer)
    if (document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen").catch(() => null);
  };
  document.addEventListener("visibilitychange", acquire);
  acquire();
  return () => {
    document.removeEventListener("visibilitychange", acquire);
    try { localStorage.removeItem(READ_HIDDEN); } catch {}
    lock?.release().catch(() => {});
  };
}

// A photo of a page askew or curled, laid flat (flatten.js, in a worker): the
// same photo when it's flat already, or it can't be done. One wider than it's
// tall may be two pages, each curled its own way: its halves are flattened once
// it's cut (splitPage: half).
let flattening = Promise.resolve(); // one at a time, for memory
let flattenerHung = false; // the rest of the visit's photos aren't kept waiting for it
function flatPhoto(blob, half = false) {
  const made = flattening.then(async () => {
    if (flattenerHung) return blob;
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    if (!half && bitmap.width > bitmap.height) {
      bitmap.close();
      return blob;
    }
    const flattener = new Worker("flatten.js", { type: "module" }); // (a new one each time: one kept holds on to over 100 MB)
    let timer; // (a worker the browser ends may say nothing, and the photo would never be added)
    const { blob: flat, said, error } = await new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        flattenerHung = true;
        reject(new Error("the worker didn't answer"));
      }, 30000);
      flattener.onmessage = ({ data }) => resolve(data);
      flattener.onerror = (e) => reject(new Error(e.message || "the worker failed"));
      flattener.postMessage({ bitmap }, [bitmap]);
    }).finally(() => {
      clearTimeout(timer);
      flattener.terminate();
    });
    if (error) throw new Error(error);
    // How often singers' photos need it, and how much.
    track(`photo-shape (${deviceKind}): ${flat ? "flattened" : said.patches ? "flat already" : "too few lines to tell"}`);
    return flat ?? blob;
  }).catch(() => {
    track(`photo-shape (${deviceKind}): failed`);
    return blob; // as it was taken
  });
  flattening = made;
  return made;
}

// False (and nothing added) when another scan was opened meanwhile.
// drawing: a PDF page's drawing (pdf-drawing.js), its staves for the reader.
async function addPage(image, from, mine, drawing) {
  // Our own copy: iOS can stop letting Safari read a picked photo later (e.g.
  // after the app was in the background), and an upright photo is kept as is.
  const copy = new Blob([await image.arrayBuffer()], { type: image.type });
  // Photos are turned upright when sideways. PDF pages are kept as drawn: the
  // PDF says which way up they go, and the sideways check could get an upright
  // scan wrong (a hymnbook page with the spine's shadow down one side was
  // turned onto its side, and "couldn't find music it can read", v376).
  // (Test switch ?noupright: as taken, to tell the reader's reading from the turning.)
  const keep = from === "PDF" || new URLSearchParams(location.search).has("noupright");
  const blob = keep ? copy : await flatPhoto(await uprightPhoto(copy));
  if (mine !== scan) return false;
  const p = { blob, url: URL.createObjectURL(blob), from };
  if (drawing) p.drawing = drawing;
  scan.pages.push(p);
  scan.done = false; // changed: Read music reads it
  delete scan.settings.systemsChecked; // its systems aren't yet (nor whether it's two pages)
  $("no-music-send").hidden = true; // the pages have changed
  // One tile more, not the grid again: for a long PDF that built every page's
  // picture again for each page added.
  $("pages").append(pageTile(p, scan.pages.length - 1));
  showComing();
  return true;
}

// A page's music as copyist wrote it (its MusicXML's software).
const COPYIST_XML = /<software>fermata/;

// A PDF read through by copyist (pdf-drawing.js): its pages' music is there
// already, so Read music has nothing to read on them (no models, no waiting).
// A page copyist found no music on goes to the reader, which leaves out a
// cover and reads a page copyist can't (a scan in among the drawn pages).
// A page turned while the PDF opened is no longer the page copyist read.
function useReading(mine, added, read, widths) {
  if (mine !== scan) return 0;
  let xmls = null;
  try {
    xmls = pageXml(read, widths);
  } catch {}
  if (!xmls || xmls.every((x) => !x)) return 0;
  let n = 0;
  // (Some pages' music from the reader, for bars copyist left unread: checked
  // against copyist's when they're read, see sameStaves.)
  if (read.skip) mine.settings.mixed = true;
  added.forEach(({ page, blob }, i) => {
    if (xmls[i] && page.blob === blob && scan.pages.includes(page)) {
      page.xml = xmls[i];
      page.byCopyist = true;
      n++;
    }
  });
  renderPages();
  return n;
}

// Whether the pages the reader read have as many staves as those copyist read
// of the same score: they are matched from page to page by their order (and
// grouped into parts as copyist's are: score.js, regroupStaves).
function sameStaves(pages) {
  return new Set(pages.map((p) => parsePage(p.xml).parts.reduce((n, x) => n + x.staves, 0))).size === 1;
}

// Why a picked file can't be used, in words a user can act on.
async function unreadableReason(file) {
  if (file.size === 0) return "the file is empty. If it's in Google Photos or Drive, download it to the phone first";
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (/ftyp(heic|heix|hevc|heif|mif1|msf1)/.test(head)) {
    return "it's a HEIC photo, which Chrome can't open. Use Take photo, or set the camera to save JPEG";
  }
  return "it isn't an image or PDF this browser can open";
}

// from: "camera" (Take photo) or "photo" (picked); a PDF's pages are "PDF".
// Read music waits until every page is in: tapped part-way through a PDF, it
// saved (and, restarted, carried on with) only the pages added so far.
async function addFiles(files, from = "photo") {
  const mine = scan;
  const problems = (mine.problems = (mine.adding && mine.problems) || []); // (with those of the photos still being added)
  mine.adding++;
  $("recognise").disabled = true;
  // A place for each photo at once: getting one ready can take seconds, with
  // nothing to show it was coming. (A PDF says which page it's on.)
  let coming = files.filter((f) => f.type.startsWith("image/")).length;
  const come = (n) => {
    coming += n;
    mine.coming += n;
    if (mine === scan) showComing();
  };
  mine.coming = (mine.coming ?? 0) + coming;
  showComing();
  // After the ones already being added, so the pages keep their order.
  const before = mine.added;
  let done;
  mine.added = new Promise((r) => (done = r));
  await before;
  const had = problems.length;
  try {
    if (mine !== scan) return false;
    for (const f of files) {
      const name = f.name || "file";
      try {
        if (await isPdf(f)) {
          if (!$("scan-name").value.trim()) $("scan-name").value = name.replace(/\.pdf$/i, "");
          try {
            // (Test switches: ?nodrawing, staves found by segnet and read by
            // the reader, as before; ?nocopyist, read by the reader.)
            const q = new URLSearchParams(location.search);
            const { drawings, read, why, program } = q.has("nodrawing") ? { drawings: [] } : await pdfReading(await f.arrayBuffer());
            const added = [];
            const widths = [];
            await pdfPages(f, async (blob, n, count, w, h) => {
              if (mine !== scan) throw new Stopped();
              setPageStatus(`Opening ${name}: page ${n} of ${count}`);
              if (await addPage(blob, "PDF", mine, drawings[n - 1])) added.push({ page: scan.pages.at(-1), blob: scan.pages.at(-1).blob });
              widths.push(Math.round(w * Math.min(1, 4200 / Math.max(w, h)))); // as normalise() gives it to the reader
            });
            const used = read && !q.has("nocopyist") && added.length === read.pages.length ? useReading(mine, added, read, widths) : 0;
            // Which PDFs copyist reads, and why the others go to the reader:
            // "pdf-open (iPhone v399): copyist (Sibelius)", ": no staves drawn
            // (a scanning app)"...: and the program that made it, so which
            // programs' PDFs copyist doesn't read through.
            track(`pdf-open (${deviceTag}): ${used ? (used === added.length ? "copyist" : "copyist, some pages") : read ? "copyist, not used" : why || "not tried"} (${program ?? "unknown"})`);
          } catch (e) {
            if (!(e instanceof Stopped)) problems.push(`Couldn't open ${name}: ${e.message}`);
          }
        } else await addPage(f, from, mine);
      } catch {
        // (A file the browser can't read fails at the first look at it, PDF or not.)
        problems.push(`Couldn't add ${name}: ${await unreadableReason(f).catch(() => "it couldn't be read")}.`);
      }
      if (f.type.startsWith("image/")) come(-1);
      if (mine !== scan) return false; // another scan is open now: the rest aren't its pages
    }
    setPageStatus(problems.join("\n"));
    return problems.length === had;
  } finally {
    done();
    come(-coming); // (stopped part-way)
    mine.adding--;
    if (mine === scan) $("recognise").disabled = scan.adding > 0 || !scan.pages.length;
  }
}

$("camera").onclick = () => firstStep("camera opened");
$("gallery").onclick = () => firstStep("images picker opened");
$("camera").onchange = (e) => {
  if (e.target.files.length) firstStep("photo taken");
  addFiles([...e.target.files], "camera");
  e.target.value = "";
};
$("gallery").onchange = (e) => {
  if (e.target.files.length) firstStep("images or PDF chosen");
  addFiles([...e.target.files]);
  e.target.value = "";
};

// Page i's fixed systems are no longer its own (the page was turned), or the
// page has gone (gone: the later pages' move up one).
function forgetHints(s, i, gone) {
  if (!s.settings.systemHints) return;
  const hints = {};
  for (const [k, v] of Object.entries(s.settings.systemHints)) if (+k !== i) hints[gone && +k > i ? +k - 1 : k] = v;
  s.settings.systemHints = hints;
}

async function rotatePage(p) {
  const s = scan;
  const put = (blob) => {
    p.blob = blob;
    URL.revokeObjectURL(p.url);
    p.url = URL.createObjectURL(blob);
    renderPages();
    if (zoomed === p) $("page-zoom-img").src = p.url;
  };
  s.adding++; // Read music waits: it would find the systems on one picture and read the notes on another
  $("recognise").disabled = true;
  try {
    // (after a turn still being made: tapped twice quickly, it's turned twice)
    const turning = (p.turning = Promise.resolve(p.turning).catch(() => {}).then(async () => {
      const turned = await rotateBlob(p.blob, 90);
      if (s !== scan || !s.pages.includes(p)) return null; // another scan was opened meanwhile, or the page removed
      // Turned, it's another picture: its music and its systems are found (and checked) again.
      s.done = false;
      delete p.xml;
      delete p.layout;
      delete p.parts;
      delete p.classes;
      delete p.drawing; // drawn upright
      forgetHints(s, s.pages.indexOf(p), false);
      delete s.settings.systemsChecked;
      put(turned);
      return turned;
    }));
    const turned = await turning;
    if (!turned || p.from === "PDF") return;
    // Shown turned at once, and flattened when that's done, unless it has been turned again by then.
    const flat = await flatPhoto(turned);
    if (flat !== turned && p.blob === turned && s === scan && s.pages.includes(p)) put(flat);
  } catch {
    if (s === scan) setPageStatus(`Couldn't turn page ${s.pages.indexOf(p) + 1}: ${LOST_PICTURE}.`);
  } finally {
    s.adding--;
    if (s === scan) $("recognise").disabled = s.adding > 0 || !s.pages.length;
  }
}

// A page full-screen, to check it's the right way up and readable; Rotate
// turns it as the small button does. Back closes it.
let zoomed = null;
function openZoom(p) {
  zoomed = p;
  $("page-zoom-img").src = p.url;
  $("page-zoom-num").textContent = `Page ${scan.pages.indexOf(p) + 1} of ${scan.pages.length}`;
  $("page-zoom").hidden = false;
  history.pushState({ ...history.state, zoom: true }, "");
}
function closeZoom(nav = true) {
  if ($("page-zoom").hidden) return;
  $("page-zoom").hidden = true;
  zoomed = null;
  if (nav && history.state?.zoom) history.back();
}
$("page-zoom-close").onclick = () => closeZoom();
$("page-zoom-rotate").onclick = () => zoomed && !reading && rotatePage(zoomed);

function pageTile(p, i) {
  const li = document.createElement("li");
  li.innerHTML = `<img alt="Page ${i + 1}"><span class="num">${i + 1}</span>
    <button class="rotate" aria-label="Rotate page ${i + 1}">&#8635;</button>
    <button class="remove" aria-label="Remove page ${i + 1}">&times;</button>`;
  li.querySelector("img").src = p.url;
  li.querySelector("img").onclick = () => openZoom(p);
  li.querySelector(".rotate").onclick = () => rotatePage(p);
  li.querySelector(".remove").onclick = () => {
    URL.revokeObjectURL(p.url);
    forgetHints(scan, scan.pages.indexOf(p), true);
    scan.pages.splice(scan.pages.indexOf(p), 1);
    scan.done = false;
    renderPages();
  };
  return li;
}
// The photos still being added: a place for each, after the pages there are.
function showComing() {
  for (const li of $("pages").querySelectorAll(".coming")) li.remove();
  for (let i = 0; i < (scan.coming ?? 0); i++) {
    $("pages").append(Object.assign(document.createElement("li"), { className: "coming", textContent: `Adding page ${scan.pages.length + i + 1}…` }));
  }
}
function renderPages() {
  $("no-music-send").hidden = true; // the pages have changed
  $("pages").replaceChildren(...scan.pages.map(pageTile));
  showComing();
  $("recognise").disabled = scan.adding > 0 || scan.pages.length === 0;
}

// Apply EXIF rotation and cap the size. homr autocrops before resizing to
// 1920 px wide, so keep typical phone resolution (~4000 px) intact.
// page: noted on it is the size the reader gets, in megapixels (counted when a
// page has no music).
async function normalise(blob, page) {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const scale = Math.min(1, 4200 / Math.max(bmp.width, bmp.height));
  const canvas = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // (a transparent picture's page: the reader took it for black)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  if (page) page.mp = Math.max(1, Math.round((canvas.width * canvas.height) / 1e6));
  if (page) page.shape = canvas.width > canvas.height ? "landscape" : "portrait";
  if (page) page.dims = [canvas.width, canvas.height]; // the size the reader gets: its positions are on this
  const png = await canvas.convertToBlob({ type: "image/png" });
  canvas.width = canvas.height = 0; // its memory back now, not when collected (see pdf-pages.js)
  return png.arrayBuffer();
}

// A saved page whose picture the phone has lost can't be read again: say
// what to do rather than show the browser's error.
const LOST_PICTURE = "the phone has lost the picture of this page. Tap Discard this scan, then add the pages or PDF again";
async function pagePixels(blob, page) {
  try {
    // The native app's reader opens a PNG or a JPEG itself, turned as its tag
    // says: the picture goes as it is, not decoded and made into a PNG again
    // first (14 s a page on a phone's WebView). Not one it can't take so (too
    // large, or another kind of picture).
    if (NATIVE) {
      const bytes = await blob.arrayBuffer();
      const size = window.PartsongNativeReader.size(bytes);
      if (size) {
        const [w, h] = size;
        if (page) page.mp = Math.max(1, Math.round((w * h) / 1e6));
        if (page) page.shape = w > h ? "landscape" : "portrait";
        if (page) page.dims = [w, h];
        return bytes;
      }
    }
    return await normalise(blob, page);
  } catch {
    throw new Error(LOST_PICTURE);
  }
}

let requestId = 0;
// systems: the user's systems for this page ([top, bottom] ranges), if fixed.
// classes: the page's segmentation from layoutPage, so it isn't worked out twice.
// drawing: a PDF page's drawing (pdf-drawing.js): its staves without segnet.
// read: the score's id, for one of several asked for together (readAhead).
function recognisePage(image, systems, classes, drawing, read) {
  return ask({ type: "recognise", image, systems: systems?.length ? JSON.stringify(systems) : "", classes, drawing, ahead: !!read, read }, [image]);
}

// The iPhone app: every page is handed to its reader at the start, which reads
// them one after another. iOS stops this page while the singer is in another
// app, and lets the app's own reading go on (native/app, away.rs); handed over
// a page at a time, the read stopped at the end of the page it was on.
// Each page -> its music (or, finding, its systems), as it comes.
function readAhead(s, finding = false) {
  const mine = worker;
  const asked = new Map();
  allHanded = false;
  let before = Promise.resolve(); // one picture at a time, for memory: the one before handed over
  s.pages.forEach((p, i) => {
    if (p.xml || (finding && p.layout)) return;
    const systems = s.settings.systemHints?.[i];
    const asking = before.then(async () => {
      const image = worker === mine ? await pagePixels(p.blob, p) : null;
      if (worker !== mine) throw new Stopped();
      const answer = finding ? layoutPage(image, systems, p.drawing, s.id) : recognisePage(image, systems, p.classes, p.drawing, s.id);
      answer.catch(() => {}); // (said when the read comes to it)
      return { answer };
    });
    before = asking.then(() => mine.handed).catch(() => {});
    const answer = asking.then((a) => a.answer);
    answer.catch(() => {});
    asked.set(p, answer);
  });
  before.then(() => worker === mine && (allHanded = true));
  return asked;
}
// Every page of the step is with the app: till then, leaving it would stop the read.
let allHanded = false;

// The page's systems before reading any staff: { systems: per system its
// staves' [x0, y0, x1, y1] on the photo, classes }.
function layoutPage(image, systems, drawing, read) {
  return ask({ type: "layout", image, systems: systems?.length ? JSON.stringify(systems) : "", drawing, ahead: !!read, read }, [image]);
}

function ask(msg, transfer) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    // Stopped while a photo was being prepared: the reader is already gone.
    if (!worker) return reject(new Stopped());
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id }, transfer);
  });
}

let readTapped = 0;
$("recognise").onclick = () => {
  // (Read music becomes Stop reading under the same thumb: a second tap straight after isn't a wish to stop)
  if (reading) return Date.now() - readTapped > 1500 ? stopReading?.() : undefined;
  readTapped = Date.now();
  firstStep("read music");
  readScan();
};

// The reader's errors for a page with no music (homr-rs: "No staffs found",
// "No noteheads or clefs found"; earlier "No noteheads found").
const NO_MUSIC = /No (staffs|noteheads|noteheads or clefs) found\s*$/;
// The reader (WebAssembly) running out of memory, as each browser says it, and
// onnxruntime with no room for a model ("Can't create a session. failed to
// allocate a buffer of size 52861122.": a 2 GB Android, three times on one score;
// or "std::bad_alloc").
const OUT_OF_MEMORY = /out of memory|unreachable|failed to allocate a buffer|bad_alloc/i;

// ---------- two phases: the systems on every page, then the staves ----------
// Finding each page's systems is quick; reading every staff is the slow part.
// So the systems come first, shown on every page to check (as Check and fix
// systems does), and the staves are read once you tap Read music.

// Pages (indexes) whose systems give other parts than most pages' do.
function doubtfulPages(s, todo) {
  const shape = (i) => s.pages[i].parts?.join(",");
  const freq = new Map();
  for (const i of todo) if (shape(i)) freq.set(shape(i), (freq.get(shape(i)) ?? 0) + 1);
  const usual = [...freq].sort((a, b) => b[1] - a[1])[0]?.[0];
  return todo.filter((i) => shape(i) && shape(i) !== usual);
}

// A photo cut in two at x (a position on the page as the reader got it, whose
// width was w), from the full-size picture: [left, right] blobs.
async function cutPhoto(blob, x, w) {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const cut = Math.round((x / w) * bmp.width);
  const type = blob.type === "image/png" ? "image/png" : "image/jpeg";
  const half = async (x0, x1) => {
    // At most the size a page is read at (a 48 MP photo's half is over what Safari draws on a canvas).
    const k = Math.min(1, 4200 / Math.max(x1 - x0, bmp.height));
    const c = new OffscreenCanvas(Math.round((x1 - x0) * k), Math.round(bmp.height * k));
    c.getContext("2d").drawImage(bmp, x0, 0, x1 - x0, bmp.height, 0, 0, c.width, c.height);
    const out = await c.convertToBlob({ type, quality: 0.92 });
    c.width = c.height = 0; // its memory back now, not when collected (see pdf-pages.js)
    return out;
  };
  try {
    return [await half(0, cut), await half(cut, bmp.width)];
  } finally {
    bmp.close();
  }
}

// Page i is two pages side by side (an open book, or a page in two columns):
// replaced by its left and right halves, whose systems are found next.
// Read as one page its staves mix up into one muddled part (92 bars for 38).
const TWO_PAGES = "two pages in the new photo"; // (a new photo of one page: retakePage)
function uncut(s, i) { // read as it is, and said
  s.pages[i].noSplit = true;
  (s.splitNotes ??= []).push(`Page ${i + 1} looks like two pages side by side, but it couldn't be cut in two, so some of its music may be missed. A photo of each page reads better.`);
}
async function splitPage(s, i, x) {
  const p = s.pages[i];
  let left, right;
  try {
    [left, right] = await cutPhoto(p.blob, x, p.dims[0]);
    if (!isFromPdf(p)) [left, right] = [await flatPhoto(left, true), await flatPhoto(right, true)];
  } catch {
    uncut(s, i); // (a picture too big, or lost)
    return false;
  }
  URL.revokeObjectURL(p.url);
  // (Of a saved score, the left half is what was read before: moveChoices. Its picture isn't the same.)
  const half = (blob, was) => ({ blob, url: URL.createObjectURL(blob), from: p.from, fromPdf: p.fromPdf, noSplit: true, was });
  s.pages.splice(i, 1, half(left, p.was), half(right));
  (s.splitNotes ??= []).push(`Page ${i + 1} was two pages side by side, so it's now pages ${i + 1} and ${i + 2}.`);
  track("spread-split");
  renderPages();
  // The photos are stored already: the two halves now (and the music read so far, by page).
  s.photosChanged = true;
  await saveProgress(s, {});
  return true;
}
const splitNote = (s) => (s.splitNotes?.length ? ` ${s.splitNotes.join(" ")}` : "");

let findingUnchecked = false; // finding systems, with no check open (the keep-open hint is on the reading screen)
async function checkSystems(s, stopped) {
  let todo = s.pages.map((_, i) => i).filter((i) => !s.pages[i].xml);
  // Once the check is open, each page is shown on it as soon as its systems are
  // found, so you check while the rest are found; Read music waits for the last.
  let check = null;
  let finderRan = false;
  // Keep it open: said here until the check opens (its bar says it then), as
  // the check may not open at all.
  $("read-hint").hidden = readsOnHidden();
  findingUnchecked = true;
  // The check opens only once a page's systems differ (in staves, or in which
  // are a piano's) from the first page's first system: every system alike, over
  // two or more, is read without it (the test photos: grouped right, 10 of 10
  // scores). Read again, systems you fixed, and a photo split in two are always shown.
  const always = s.rereading || Object.keys(s.settings.systemHints ?? {}).length > 0;
  let shape = null;
  let systems = 0;
  const alike = (i) => {
    const page = s.pages[i];
    if (!page.layout.length) return true;
    shape ??= { staves: page.layout[0].length, parts: page.parts?.join(",") };
    systems += page.layout.length;
    return page.layout.every((sys) => sys.length === shape.staves) && page.parts?.join(",") === shape.parts;
  };
  if (NATIVE) window.PartsongNativeReader.progress?.(s.pages.filter((p) => p.xml || p.layout).length, s.pages.length, "finding");
  const ahead = NATIVE && window.PartsongNativeReader.ahead ? readAhead(s, true) : null;
  try {
    // (A page that turns out to be two is replaced by its halves, which come next.)
    for (let i = 0; i < s.pages.length; i++) {
      if (s.pages[i].xml) continue;
      // Progress is on the status line until the check opens, then on its bar.
      pageLabel = check ? "" : `Page ${i + 1} of ${s.pages.length}`;
      s.working = i; // for an error's message and record: the page it was on
      crumb(`finding systems: page ${i + 1} of ${s.pages.length}`);
      if (!check) setPageStatus("finding lines of music…");
      check?.waiting(`Finding systems: page ${i + 1} of ${s.pages.length}…`);
      // A page whose systems were found before the app was closed (a phone
      // reloading under memory pressure) isn't done again.
      if (!s.pages[i].layout) {
        try {
          finderRan = true;
          // (not asked for ahead: the halves of a page that was two)
          const r = await Promise.race([ahead?.get(s.pages[i]) ?? layoutPage(await pagePixels(s.pages[i].blob, s.pages[i]), s.settings.systemHints?.[i], s.pages[i].drawing), stopped]);
          const dims = s.pages[i].dims;
          const cut = s.pages[i].noSplit || !dims ? null : spreadGutter(r.systems, dims[0], dims[1], r.beside);
          // (Before its systems are kept: Read music pressed again must find this again.)
          if (cut != null && s.pages[i].retaken) throw new Error(TWO_PAGES);
          s.pages[i].layout = r.systems;
          s.pages[i].parts = r.parts;
          s.pages[i].classes = r.classes;
          // Not where this page or a later one has fixed systems: they go by the page's number.
          // (A score read again is cut too: from 18 to 22 Dec only the left page was read.)
          const fixed = Object.keys(s.settings.systemHints ?? {}).some((k) => Number(k) >= i);
          if (cut != null && fixed) uncut(s, i);
          if (cut != null && !fixed && (await splitPage(s, i, cut))) {
            if (check) $("check-intro").textContent = CHECK_INTRO + splitNote(s);
            i--; // the left half
            continue;
          }
          await saveProgress(s, { found: foundLayouts(s), resumes: 0 });
          s.resumes = 0; // progress
        } catch (e) {
          // No music on it: the reading leaves it out.
          if (e instanceof Stopped || !NO_MUSIC.test(e.message)) throw e;
        }
      }
      if (s.pages[i].layout) {
        if (!check && (always || s.splitNotes?.length || !alike(i))) {
          pageLabel = "";
          setPageStatus("");
          findingUnchecked = false;
          $("read-hint").hidden = true; // (the check's bar says it)
          check = openCheck(s);
          if (s.splitNotes?.length) $("check-intro").textContent = CHECK_INTRO + splitNote(s);
          for (let j = 0; j < i; j++) if (!s.pages[j].xml && s.pages[j].layout) check.add(j);
        }
        check?.add(i);
      }
    }
    pageLabel = "";
    todo = s.pages.map((_, i) => i).filter((i) => !s.pages[i].xml);
    // One system alone says nothing about the others: shown.
    if (!check && systems === 1) {
      setPageStatus("");
      findingUnchecked = false;
      $("read-hint").hidden = true;
      check = openCheck(s);
      for (const i of todo) if (s.pages[i].layout) check.add(i);
    }
    if (!check && systems) track("systems-check-skipped");
    const found = `Systems (staves in each): ${todo.map((i) => `p${i + 1} ${(s.pages[i].layout ?? []).map((sys) => sys.length).join(",") || "none"} parts ${s.pages[i].parts?.join("") ?? "-"}`).join("; ")}`;
    console.log("[omr]", found);
    remember(readerLog, found, 40);
    // A new reader for the notes, started while the pages are checked: the
    // staff finder's working memory is never given back (WebAssembly memory
    // can't shrink), and it stayed through the whole of reading the notes.
    // iPhone simulator, Safari, 3 runs each: while reading, highest 1,016 ->
    // 675 MB (2 photos), 1,015 -> 669 (5 photos), low memory 779 -> 586. The
    // iPhones the phone closed mid-read were closed then (problem log, 21-22
    // Nov). The models come from storage again: about a second, unseen here.
    // Not a reader holding its models in memory (storage refused them): a new
    // one would download them again.
    if (finderRan && !readerHeld) {
      resetWorker();
      startWorker();
    }
    if (check) {
      if (NATIVE) window.PartsongNativeReader.hold?.(false); // (it's waiting for the singer)
      const hints = await Promise.race([check.done(doubtfulPages(s, todo)), stopped]);
      if (NATIVE) window.PartsongNativeReader.hold?.(true);
      if (Object.keys(hints).length) {
        track("systems-check-fixed");
        s.settings.systemHints = { ...(s.settings.systemHints ?? {}), ...hints };
      }
    }
  } finally {
    pageLabel = "";
    findingUnchecked = false;
    $("read-hint").hidden = true;
    $("systems-check").hidden = true;
    $("recognise").hidden = false;
    $("check-list").replaceChildren(); // its full-size page pictures aren't kept
  }
  // ("skipped": no one looked, so the systems can still be fixed after reading)
  s.settings.systemsChecked = check || !systems ? true : "skipped";
  // Reading again: the saved score stays as it was until the new reading is saved.
  await saveProgress(s, { systemHints: s.settings.systemHints, systemsChecked: s.settings.systemsChecked });
}

// The check screen: pages are added as their systems are found; done()
// marks the unusual ones, lets Read music be tapped, and resolves with the
// systems of the pages changed (page -> [top, bottom] ranges).
$("check-stop").onclick = () => $("recognise").click();
const CHECK_LINES = "Staves sung at the same moment belong to one line of music: the bar down the left shows each one, and a green line where it ends. If a green line is in the wrong place, tap between two staves to add or remove one.";
const CHECK_INTRO = `Pages appear as they're found. ${CHECK_LINES}`;
function openCheck(s) {
  const drafts = {};
  let finished = false; // every page's systems found
  const labels = {};
  $("check-list").replaceChildren();
  $("check-systems").textContent = "";
  $("check-intro").textContent = CHECK_INTRO;
  // Stop reading moves into the bar at the bottom as Cancel (the button above
  // scrolls away), and becomes Next once every page's systems are found.
  $("check-done").hidden = true;
  $("check-done").onclick = null;
  $("check-stop").hidden = false;
  $("recognise").hidden = true;
  $("check-wait").textContent = "Finding systems…";
  // In the bar, where it's seen while checking (read-hint shows once reading the notes): phones close
  // apps left in the background, and this is the long wait (GoatCounter,
  // 18 Nov: most Android restarts here were "in the background").
  $("check-keep").hidden = readsOnHidden();
  $("systems-check").hidden = false;
  $("systems-check").scrollIntoView({ behavior: SMOOTH, block: "start" });
  return {
    add(i) {
      const label = (labels[i] = Object.assign(document.createElement("p"), { className: "check-page", textContent: `Page ${i + 1}` }));
      const div = Object.assign(document.createElement("div"), { className: "page" });
      const img = document.createElement("img");
      img.alt = `Page ${i + 1}`;
      img.src = s.pages[i].url;
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("preserveAspectRatio", "none");
      const g = document.createElementNS(SVG, "g");
      svg.append(g);
      const d = (drafts[i] = pageRows(i, s.pages[i].layout.map((staves, index) => ({ index, staves: staves.map(([, y0, , y1]) => ({ y0, y1 })) }))));
      img.onload = () => {
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        d.w = img.naturalWidth * scale;
        d.h = img.naturalHeight * scale;
        svg.setAttribute("viewBox", `0 0 ${d.w} ${d.h}`);
        drawGaps(g, d, d.w);
      };
      svg.onclick = (e) => {
        // Taps are logged (where, and the page's gaps after: | a system's end,
        // . inside one) so a report shows what a tap did.
        if (!d.w) return remember(readerLog, `Check tap p${i + 1}: picture not loaded yet`, 40);
        const rect = svg.getBoundingClientRect();
        const y = ((e.clientY - rect.top) / rect.height) * d.h;
        if (toggleGap(d, y)) drawGaps(g, d, d.w);
        $("check-systems").textContent = systemsCount(drafts, finished);
        const gaps = d.rows.slice(1).map((row, k) => `${Math.round((d.rows[k].y1 + row.y0) / 2)}${d.splits[k] ? "|" : "."}`);
        remember(readerLog, `Check tap p${i + 1} at y ${Math.round(y)} of ${Math.round(d.h)}: ${gaps.join(" ")}`.slice(0, 200), 40);
      };
      div.append(img, svg);
      $("check-list").append(label, div);
      $("check-systems").textContent = systemsCount(drafts, finished);
    },
    waiting(text) {
      $("check-wait").textContent = text;
    },
    done(doubtful) {
      finished = true;
      $("check-systems").textContent = systemsCount(drafts);
      for (const i of doubtful) if (labels[i]) labels[i].textContent += ": laid out differently from the others, so check its green lines";
      const which = doubtful.map((i) => i + 1);
      const named = which.length > 1 ? `Pages ${which.slice(0, -1).join(", ")} and ${which.at(-1)} look` : `Page ${which[0]} looks`;
      $("check-intro").textContent = CHECK_LINES + (which.length ? ` ${named} unusual.` : "") + splitNote(s);
      $("check-wait").textContent = "Green lines look right?";
      $("check-keep").hidden = true;
      $("check-stop").hidden = true;
      $("check-done").hidden = false;
      return new Promise((resolve) => {
        $("check-done").onclick = () => {
          const hints = {};
          for (const [i, d] of Object.entries(drafts)) if (d.h && d.splits.some((x, k) => x !== d.initial[k])) hints[i] = fixBands(d, d.h);
          resolve(hints);
        };
      });
    },
  };
}

// While reading, the Read music button stops it: the reader is shut down at
// once (even mid-page; it starts again for the next read). Pages already read
// are kept, and Read music carries on from the next one.
let stopReading = null;
class Stopped extends Error {}

async function readScan() {
  if (reading || scan.done) return;
  reading = true;
  const s = scan; // this read's scan, whatever opens meanwhile
  // A saved scan's PDF drawings (scanEntry) back on their pages.
  // (By the page's number there: pages may have been taken out since.)
  for (const p of s.pages) {
    p.drawing ??= s.settings.drawings?.[p.was] ?? undefined;
    p.fromPdf ??= s.settings.fromPdf?.[p.was];
  }
  delete s.settings.drawings;
  delete s.settings.fromPdf;
  $("no-music-send").hidden = true;
  $("scan").classList.add("reading");
  $("recognise").textContent = "Stop reading";
  const stopped = new Promise((_, reject) => {
    stopReading = () => {
      reject(new Stopped());
      for (const p of pending.values()) p.reject(new Stopped());
      pending.clear();
      resetWorker();
    };
  });
  stopped.catch(() => {});
  const release = keepAwake();
  delete s.working;
  s.id ??= crypto.randomUUID();
  s.created ??= Date.now();
  startCrumbs(s.id);
  let saved = !s.rereading && (await db.put(scanEntry(s, true)).then(() => true, () => false));
  s.photosChanged = !saved; // (an earlier save of it may have other photos)
  if (saved && reloadForThreads()) return;
  // Pages counted (countPages) only for a read of every page in one go, once
  // the reader had started: a carried-on read did only the rest, and a reader
  // that never started says nothing about pages.
  let fresh = false;
  let started = false;
  try {
    // Every page's music there already (a PDF copyist read through): no
    // reader, so no models to download and nothing to wait for.
    const byCopyist = s.pages.every((p) => p.byCopyist);
    const needsReader = s.pages.some((p) => !p.xml);
    if (needsReader) {
      if (NATIVE) window.PartsongNativeReader.hold?.(true); // (Android keeps the app going to the end of the read: finally, below)
      startWorker();
      await Promise.race([workerReady, stopped]);
    }
    started = true;
    if (NATIVE && window.PartsongNativeReader.ahead) watchReadsOn();
    const t0 = performance.now();
    // Only a read of every page gives the time a whole score takes.
    fresh = s.pages.every((p) => !p.xml);
    // Systems you've just fixed are read as they are; Read again shows them
    // to check (the reader may group them differently now).
    if (!s.settings.systemsChecked && needsReader) {
      await checkSystems(s, stopped);
      await Promise.race([workerReady, stopped]); // the new reader (see checkSystems)
    }
    // (GoatCounter, 19 Nov: reads restarted here too, in the background.)
    $("read-step").hidden = false;
    $("read-hint").hidden = readsOnHidden();
    readAway(true);
    if (NATIVE) window.PartsongNativeReader.progress?.(s.pages.filter((p) => p.xml).length, s.pages.length, "reading"); // (the iPhone app: shown by the system while it reads on out of sight)
    const ahead = NATIVE && window.PartsongNativeReader.ahead ? readAhead(s) : null;
    let dropped = false;
    // How long is left, from the pages read so far (before the first is done,
    // from what a page took the last time on this device).
    const began = performance.now();
    let pagesRead = 0;
    let perPage = 0;
    try { perPage = Number(localStorage.getItem(PAGE_SECONDS_KEY)) || 0; } catch {}
    for (let i = 0; ; i++) {
      if (i >= s.pages.length) {
        if (!s.settings.mixed) break;
        // Every page read, some by copyist and some by the reader: if their
        // staves don't match, the reader reads copyist's pages too.
        delete s.settings.mixed;
        const agree = sameStaves(s.pages);
        track(`pdf-pages (${deviceTag}): ${agree ? "copyist's and the reader's joined" : "all read again"}`);
        if (agree) break;
        for (const p of s.pages) if (COPYIST_XML.test(p.xml)) [p.xml, p.byCopyist] = [undefined, false];
        i = -1;
        continue;
      }
      if (s.pages[i].xml) continue;
      if (pagesRead) perPage = (performance.now() - began) / 1000 / pagesRead;
      const left = perPage * s.pages.slice(i).filter((q) => !q.xml).length;
      pageLabel = `Page ${i + 1} of ${s.pages.length}${left ? (left < 50 ? " \u00b7 under a minute left" : ` \u00b7 about ${Math.round(left / 60)} min left`) : ""}`;
      s.working = i;
      crumb(`reading the notes: page ${i + 1} of ${s.pages.length}`);
      setPageStatus("finding staves…");
      try {
        const classes = s.pages[i].classes;
        if (!ahead) s.pages[i].classes = null;
        s.pages[i].xml = await Promise.race([ahead?.get(s.pages[i]) ?? recognisePage(await pagePixels(s.pages[i].blob, s.pages[i]), s.settings.systemHints?.[i], classes, s.pages[i].drawing), stopped]);
        s.pages[i].classes = null;
        pagesRead++;
      } catch (e) {
        // A cover or words-only page: leave it out and read the rest (unless
        // it's the only page left, when the error is the answer).
        // Nor a new photo of a page of a saved score: the score keeps the page it had.
        if (e instanceof Stopped || s.pages.length === 1 || s.pages[i].retaken || !NO_MUSIC.test(e.message)) throw e;
        track("read-skipped-page");
        URL.revokeObjectURL(s.pages[i].url);
        s.pages.splice(i, 1);
        forgetHints(s, i, true);
        renderPages();
        i--;
        dropped = true;
      }
      s.resumes = 0; // progress
      if (NATIVE) window.PartsongNativeReader.progress?.(s.pages.filter((p) => p.xml).length, s.pages.length);
      // The photos are stored already: written again only when a page was
      // left out (every page's bytes, copied and rewritten for each page read).
      if (dropped) s.photosChanged = true;
      if (saved) await saveProgress(s, { pages: s.pages.map((p) => p.xml ?? null), found: foundLayouts(s), resumes: 0 });
      dropped = false;
    }
    pageLabel = "";
    const secs = Math.round((performance.now() - t0) / 1000);
    readSeconds = fresh ? secs : null;
    if (pagesRead) try { localStorage.setItem(PAGE_SECONDS_KEY, String((performance.now() - began) / 1000 / pagesRead)); } catch {}
    if (NATIVE) window.PartsongNativeReader.ready?.($("scan-name").value.trim());
    remember(readerLog, `Read ${plural(s.pages.length, "page")} in ${duration(secs)}${fresh ? "" : " (carried on from an earlier read)"}`, 40);
    setPageStatus(`Done in ${duration(secs)}`);
    track("read-ok", `${s.pages.length} page${s.pages.length === 1 ? "" : "s"}`);
    track(`read-ok (${deviceTag})${lowMemory ? ": low memory" : ""}`);
    // which read it: copyist (a PDF from a notation program), the reader, or both
    // (a page read again keeps copyist's reading, saved without the flag)
    const copyists = s.pages.filter((p) => p.byCopyist || COPYIST_XML.test(p.xml ?? "")).length;
    track(`read-by (${deviceTag}): ${copyists === s.pages.length ? "copyist" : copyists ? "copyist and homr" : "homr"}`);
    // How the reader ran, for every read that works (a phone whose GPU gives up
    // still reads, slowly, and nothing else says so): on the GPU or the CPU,
    // on several cores or one, and how long a page took. The reader's own
    // reads, start to finish (not a PDF copyist read whole, or one carried on).
    if (fresh && pagesRead && copyists < s.pages.length && !s.settings.sample) track(`read-speed (${deviceKind}): ${readerRan()}, ${group((performance.now() - began) / 1000 / pagesRead, [10, 20, 40, 80, 160])} s a page`);
    if (fresh && !s.settings.sample) countPages("ok", s.pages.length);
    if (!s.rereading && !s.settings.sample) countOutcome("ok"); // before countRead: who the singer was when this read started
    // The usual reader finished a whole read of the singer's own pages (not the sample, a reread or the end of a resumed one).
    if (!lowMemory && fresh && !s.rereading && !s.settings.sample) try { localStorage.setItem(USUAL_OK_KEY, "1"); } catch {}
    if (!s.rereading && !s.settings.sample) countRead();
    if (!s.rereading && !s.settings.sample) offerAfterRead = PHONE_WEB; // (the app is offered with the score: renderAppOffer)
    // Read: Read music does nothing more for it (tapped while the score was
    // being saved, below, it read and saved the scan a second time).
    s.done = true;
  } catch (e) {
    pageLabel = "";
    if (e instanceof Stopped) {
      // Not carried on by itself when the app next opens.
      if (saved) await saveProgress(s, { stopped: true });
      const done = s.pages.filter((p) => p.xml).length;
      setEngineStatus("");
      setPageStatus(
        s.rereading
          ? "Stopped. The score is as it was."
          : `Stopped${done ? ` after ${done} of ${s.pages.length} pages` : ""}. Tap Read music to carry on.`,
      );
      return;
    }
    // The reader ran out of memory without the phone closing the page
    // (WebAssembly: "unreachable" in Chrome, "Unreachable code should not be
    // executed" in Safari, "Out of memory"): carry on from here in low memory,
    // as after a closed page. Already in low memory: say so plainly. A panic
    // in the reader traps the same way, but the worker knows it (e.panic): a
    // bug, which low memory wouldn't get past.
    const outOfMemory = OUT_OF_MEMORY.test(e.message) && !e.panic;
    // For the problem log: where the read was, and the page it was on.
    const at = s.working ?? Math.max(0, s.pages.findIndex((p) => !p.xml));
    const facts = {
      stage: `${s.settings.systemsChecked ? "reading the notes" : "finding systems"}, page ${at + 1} of ${s.pages.length}`,
      place: e.rustStack ?? e.stack, // a panic: the Rust functions it came through
      detail: { from: s.pages[at]?.from ?? "saved", mp: s.pages[at]?.mp, shape: s.pages[at]?.shape, seen: e.seen, rereading: s.rereading },
    };
    if (outOfMemory && !lowMemory) {
      report("read-out-of-memory", e.message, facts);
      track(`read-out-of-memory (${deviceTag}): carried on in low memory`);
      if (!s.rereading && !s.settings.sample) countOutcome("out of memory");
      lowMemory = true;
      rememberLowMemory();
      resetWorker();
      setPageStatus("Running short of memory: carrying on more slowly…");
      setTimeout(readScan); // once this read has finished below
      return;
    }
    // Not carried on by itself either: it would fail the same way at each
    // launch, and be counted as the phone closing the page (read-gave-up).
    if (saved) await saveProgress(s, { stopped: true });
    if (/didn't keep the music reader/.test(e.message)) {
      notKept = false;
      try {
        localStorage.removeItem(READER_NOT_KEPT);
      } catch {}
    }
    // onnxruntime that didn't start won't in this reader: the next read gets a new one.
    if (/no available backend found|initWasm/.test(e.message)) resetWorker();
    if (e.message === TWO_PAGES) track("retake-two-pages");
    else {
      if (e.unstarted) whyUnstarted().then((file) => report("read-failed", e.message, { ...facts, detail: { ...facts.detail, file } }));
      else report(NO_MUSIC.test(e.message) ? "no-music" : "read-failed", e.message, facts);
      track("read-failed");
      track(`read-failed (${deviceTag})`);
      track(`read-failed (${deviceTag}): ${failureReason(e)}${lowMemory ? " (low memory)" : ""}`);
    }
    if (!s.rereading && !s.settings.sample) countOutcome(NO_MUSIC.test(e.message) ? "no music" : "failed");
    if (started && fresh && !s.settings.sample && !NO_MUSIC.test(e.message)) countPages("failed", s.pages.length);
    if (outOfMemory || e.panic || (NATIVE && window.PartsongNativeReader.ahead)) resetWorker(); // (ahead: the pages after it aren't read for nobody)
    // A long error ends with the actual error; show that first, since the
    // whole message can run off the bottom of a phone screen.
    const lines = e.message.trim().split("\n");
    const why = lines.length > 1 ? `${lines.at(-1)}\n\n${e.message}` : e.message;
    const page = at + 1;
    // (Not saved this time, storage being full, the scan may still be there from before.)
    const kept = saved || (e.unstarted && !s.rereading && (await db.get(s.id).catch(() => null))?.images?.length === s.pages.length);
    if (NO_MUSIC.test(e.message)) {
      countNoMusic(s.pages[page - 1], e);
      // Asked of singers who have read a score before (so they know what a
      // good photo is: their misses are the ones most likely the reader's),
      // and of anyone it happens to twice in a visit (trying again says they
      // think it's music; first-time users were never asked, and never seen).
      noMusicFails++;
      let reads = 0;
      try { reads = +(localStorage.getItem(READS) || 0); } catch {}
      $("no-music-send").hidden = !(reads > 0 || noMusicFails >= 2);
      if (!$("no-music-send").hidden) {
        track("no-music-ask: shown");
        // Below the message, often off the bottom of a phone screen: brought up.
        requestAnimationFrame(() => $("no-music-send").scrollIntoView({ behavior: SMOOTH, block: "center" }));
      }
    }
    setPageStatus(
      e.message === TWO_PAGES
        ? `The new photo of page ${page} shows two pages side by side, so the score is as it was.\nOpen the score to take another, of just that page.`
        : NO_MUSIC.test(e.message)
        ? s.pages[page - 1]?.retaken
          ? `Partsong couldn't find music it can read in the new photo of page ${page}, so the score is as it was.\nOpen the score to take another, closer, so the page fills the screen. If this one's sideways, tap ↻ on it and press Read music again.`
          : s.pages[page - 1]?.from === "PDF"
          ? `Partsong couldn't find music it can read on page ${page}. It reads printed music on five-line staves, not sol-fa letters (d r m).\nIf it's sideways, tap ↻ on it to turn it. Or remove it (×) and press Read music again.`
          : `Partsong couldn't find music it can read on page ${page}. It reads printed music on five-line staves, not sol-fa letters (d r m). If this is staff music, it may be too small in the photo.\nMove closer so the page fills the screen, and retake it${s.pages[page - 1]?.shape === "landscape" ? " (hold the phone upright for an upright page)" : ""}. If it's sideways, tap ↻ on it to turn it. Or remove it (×) and press Read music again.`
        : e.unstarted
          ? `The music reader couldn't start.\nReload the page, or close Partsong and open it again${s.rereading ? ". The score is as it was, so any change you've just made to its pages needs making again." : kept ? ". Then tap this scan in your scores to carry on: its pages are kept." : ", then add the pages again."}`
        : outOfMemory
          ? `Couldn't read page ${page}: there wasn't enough memory.\nClose other apps and browser tabs, then tap Read music to carry on from this page.`
          : /SIMD unsupported/i.test(e.message)
            ? `Couldn't read page ${page}.\n${noSimdText()}`
            : e.panic
            ? `Couldn't read page ${page}: the music reader went wrong on it, and it's been reported.\nRetaking the photo may get round it.`
            : `Couldn't read page ${page}: ${why}`,
    );
    return;
  } finally {
    reading = false;
    if (NATIVE) window.PartsongNativeReader.hold?.(false);
    endCrumbs();
    $("scan").classList.remove("reading");
    stopReading = null;
    $("systems-check").hidden = true;
    $("read-step").hidden = true;
    $("read-hint").hidden = true;
    readAway(false);
    $("recognise").textContent = "Read music";
    $("recognise").disabled = s.adding > 0 || s.pages.length === 0;
    release();
  }
  const entry = scanEntry(s, false);
  if (readSeconds) entry.readSeconds = readSeconds;
  // Which Partsong read it, on what: goes with the score when it's shared, so
  // a problem report says what read the music.
  // Some pages read again of a score an older reader read (Fix systems): the
  // others are still its, so the offer to read them again stays (oldDoubts).
  const stillOld = s.rereading && byOldReader(entry.readBy) && s.pages.some((p) => p.loaded && p.xml === p.loaded && !COPYIST_XML.test(p.xml));
  if (!stillOld) entry.readBy = { version: SHOWN_VERSION, device: deviceKind, browser: ua, at: Date.now() };
  // Pages whose staves don't agree on the bars: said when the score opens
  // (showDoubts). Not copyist's, which leaves out what it's unsure of.
  if (stillOld) {
    if (entry.oldDoubts?.length) delete entry.oldDoubts; // (worked out again; Not now stays)
  } else {
    entry.doubts = s.settings.sample ? [] : s.pages.flatMap((p, i) => (!COPYIST_XML.test(p.xml ?? "") && pageDoubt(p.xml) >= DOUBTFUL ? [i] : []));
    // (No new photo is asked for of a page drawn from a PDF.)
    entry.doubtsInPdf = [];
    for (const i of entry.doubts) if (isFromPdf(s.pages[i]) ?? (await isPdfPage(s.pages[i].blob))) entry.doubtsInPdf.push(i);
    delete entry.oldDoubts;
    if (!s.settings.sample) track(`pages-doubtful (${deviceKind}): ${entry.doubts.length ? (entry.doubts.length === s.pages.length ? "all" : "some") : "none"}`);
  }
  let lost = "";
  if (s.rereading) {
    const before = await db.get(s.id).catch(() => null);
    try {
      if (before?.pages?.every(Boolean)) lost = lostChoices(moveChoices(entry, before.pages, s.pages), entry.title);
    } catch (e) {
      console.error("marks not moved", e);
    }
  }
  saved = await db.put(entry).then(() => true, () => false);
  // Another scan was opened while it was saved: the score is in the library,
  // and that scan's screen and reader are left alone.
  if (lost) setTimeout(toast, 0, lost); // (wherever the singer is by now)
  if (s !== scan) {
    if ($("scan").hidden) renderLibrary();
    return;
  }
  if (!saved) {
    const words = "Read OK, but couldn't save it on this phone (storage full?).";
    setPageStatus(words);
    setTimeout(toast, 0, words); // (the score opens over that line)
  }
  // The reader isn't kept while the score is practised (its models and
  // working memory are hundreds of MB); the next read loads it from storage.
  // Kept when it holds the models itself: the next read would download them.
  if (!readerHeld) resetWorker();
  s.id = null;
  s.rereading = false;
  // If they've gone back to the library meanwhile, it's just added there.
  if (!$("scan").hidden) openScore(entry, "replace");
  else renderLibrary();
}

// Phones' pickers grey out files of a type they don't know (.mxl, perhaps
// .musicxml), and there's no phone to check them on: on a phone every file can
// be picked, and openFiles says if one isn't a score, a PDF or MusicXML.
for (const id of ["open-xml", "open-musicxml"]) {
  if (iDevice || /Android/.test(ua)) $(id).removeAttribute("accept");
  $(id).onclick = () => firstStep(id === "open-xml" ? "open PDF" : "open MusicXML");
  $(id).onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) firstStep(id === "open-xml" ? "PDF chosen" : "MusicXML chosen");
    if (files.length) openFiles(files);
  };
}

// Score files (shared from Partsong) and MusicXML, from the picker or the
// share sheet; an ordinary PDF starts a new scan.
// A scan to look over can't be loaded while another is being read: its pages
// would replace the ones the read is working through. Shows that read instead.
function busyReading() {
  if (!reading) return false;
  show("scan");
  showNotice("Partsong is still reading a score. Open the file again when it's done.");
  return true;
}
// (The app: a PDF another app shared to it, web/native-reader.js.)
addEventListener("partsong-open", (e) => openFiles(e.detail));
async function openFiles(files) {
  try {
    const xmls = [];
    const pdfs = [];
    let name = "";
    let zipped = false;
    for (const f of files) {
      const shared = await readScoreFile(f);
      if (shared?.backup) {
        await offerImport(shared);
        continue;
      }
      if (shared) {
        track("receive: file");
        await importScore(shared, true);
        continue;
      }
      if (await isPdf(f)) {
        pdfs.push(f);
        continue;
      }
      let text;
      try {
        text = withoutFontSymbols(withoutHiddenParts(await musicXmlText(f)));
        parsePage(text);
      } catch {
        throw new Error(`${f.name || "it"} isn't a Partsong score, a PDF or a MusicXML file`);
      }
      xmls.push(text);
      name ||= f.name.replace(/\.(musicxml|xml|mxl)$/i, "");
      zipped ||= new Uint8Array(await f.slice(0, 2).arrayBuffer()).join() === "80,75"; // "PK": a file shared with no name too
    }
    // An ordinary PDF is sheet music to read: its pages, to look over before
    // Read music (step 1 of 3, as with photos).
    if (pdfs.length && !busyReading()) {
      loadScan();
      if ((await addFiles(pdfs)) && scan.pages.length) setPageStatus("Check the pages, then tap Read music.");
    }
    if (!xmls.length) return;
    const title = parsePage(xmls[0]).title || name || "Imported score";
    await importScore({ id: crypto.randomUUID(), title, created: Date.now(), pages: xmls, images: [] });
    // Is the MusicXML import used (CPDL's .mxl, or .musicxml)?
    track("open: musicxml");
    track(`open: musicxml (${deviceTag}): ${zipped ? "mxl" : "xml"}`);
  } catch (err) {
    $("library-status").textContent = `Couldn't open that file: ${err.message}`;
  }
}

// A MusicXML file's text. A .mxl file (compressed MusicXML: what CPDL and
// MuseScore usually offer) is a zip; its score is the file that
// META-INF/container.xml names, or else its first .xml or .musicxml file.
async function musicXmlText(f) {
  const b = new Uint8Array(await f.arrayBuffer());
  if (b[0] !== 0x50 || b[1] !== 0x4b) return new TextDecoder().decode(b); // not "PK"
  const v = new DataView(b.buffer);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip");
  const files = new Map();
  for (let at = v.getUint32(end + 16, true), n = v.getUint16(end + 10, true); n-- > 0; ) {
    const nameLen = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
    files.set(name, { method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), local: v.getUint32(at + 42, true) });
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  const read = async (name) => {
    const e = files.get(name);
    if (!e) throw new Error(`${name} missing`);
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const data = b.subarray(start, start + e.size);
    if (e.method === 0) return new TextDecoder().decode(data);
    if (e.method !== 8) throw new Error("unknown compression");
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
  const named = files.has("META-INF/container.xml") && (await read("META-INF/container.xml")).match(/full-path="([^"]+)"/)?.[1];
  // (The name is XML text: "Ave &amp; Maria.xml".)
  const root = named && new DOMParser().parseFromString(`<a>${named}</a>`, "application/xml").documentElement.textContent;
  return read(files.has(root) ? root : [...files.keys()].find((k) => !k.startsWith("META-INF/") && /\.(xml|musicxml)$/i.test(k)));
}

// Parts the score keeps but doesn't print (staff-details print-object="no"):
// CPDL's LilyPond editions carry each voice on a hidden staff of its own as
// well as the SA/TB staves printed. Drawn, they'd make six staves where the
// PDF has two, and parts Partsong can't sort out. Left as is if every part is hidden.
function withoutHiddenParts(text) {
  if (!text.includes('print-object="no"')) return text;
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const parts = [...doc.querySelectorAll("part")];
  // Hidden throughout, every staff of it: not a piano's hidden left hand, nor
  // a part hidden only while it rests at the start.
  const hidden = parts.filter((p) => {
    const first = p.querySelector("measure");
    const staves = Number(first?.querySelector("attributes > staves")?.textContent) || 1;
    const off = new Set([...(first?.querySelectorAll("staff-details") ?? [])].filter((d) => d.getAttribute("print-object") === "no").map((d) => d.getAttribute("number") || "1"));
    const shownLater = [...p.querySelectorAll("staff-details")].some((d) => d.getAttribute("print-object") !== "no");
    return off.size >= staves && !shownLater;
  });
  if (!hidden.length || hidden.length === parts.length) return text;
  for (const p of hidden) {
    doc.querySelector(`score-part[id="${CSS.escape(p.id)}"]`)?.remove();
    p.remove();
  }
  return new XMLSerializer().serializeToString(doc);
}

// Finale writes some lyric marks (elisions) as its music font's own symbols,
// in Unicode's private use area: no ordinary font has them, so they'd show as
// boxes ("nar□□", a Catalan carol from CPDL).
const withoutFontSymbols = (text) => text.replace(/[\uE000-\uF8FF]/g, "");

// Imports never overwrite: a score already here (same id or same name) is
// kept, and the new one gets a fresh id and a numbered name, "Title (2)".
async function asNewScore(entry) {
  const lib = await db.list();
  if (lib.some((e) => e.id === entry.id)) entry.id = crypto.randomUUID();
  const titles = new Set(lib.map((e) => e.title));
  const base = entry.title;
  for (let n = 2; titles.has(entry.title); n++) entry.title = `${base} (${n})`;
  return entry;
}

// A score shared to this device is marked, so that its first play is counted:
// do people who are sent a score get as far as hearing it?
async function importScore(entry, received = false) {
  if (received) {
    entry.received = true;
    entry.receivedPlayed = false;
  }
  await db.put(await asNewScore(entry));
  if (received) {
    track("receive-added");
    firstStep("shared score added");
  }
  openScore(entry);
}

// Before a score first leaves this device (a link, a recording or a PDF), the
// singer says they're allowed to share the music; asked once per score.
async function allowedToShare(id) {
  const entry = await stored(id);
  if (!entry || entry.shareAllowed) return true;
  return new Promise((resolve) => {
    const answer = (yes) => {
      $("rights").hidden = true;
      $("rights-yes").onclick = $("rights-no").onclick = null;
      if (yes) {
        updateEntry(id, { shareAllowed: true }, true);
        if (current?.id === id) current.shareAllowed = true;
      }
      track(yes ? "share-allowed" : "share-not-allowed");
      resolve(yes);
    };
    $("rights-yes").onclick = () => answer(true);
    $("rights-no").onclick = () => answer(false);
    $("rights").hidden = false;
    $("rights-yes").focus();
  });
}

// Shares a library score as a link (through the relay, see share.js), or as
// the PDF when the relay couldn't take it. Preparing can outlast
// the browser's "just tapped" window for the share sheet; then it's kept and
// the next tap shares it straight away.
// How a share reports progress: on the button itself when it has words
// (Preparing… / Ready to share / Shared ✓, then its label again; errors in the
// error banner), or on a status line for the icon buttons.
function shareReporter(button, status, label) {
  clearTimeout(button.revert);
  // (while it works, the button turns: styles.css, .busy)
  const busy = (kind) => { button.classList.toggle("busy", kind === "busy"); button.setAttribute("aria-busy", String(kind === "busy")); };
  if (!status) {
    return (kind, long, short) => {
      clearTimeout(button.revert);
      busy(kind);
      if (kind === "error") showError(long);
      button.textContent = kind === "error" || kind === "idle" ? label : short;
      if (kind === "done") button.revert = setTimeout(() => (button.textContent = label), 2500);
    };
  }
  return (kind, long) => {
    clearTimeout(button.revert);
    busy(kind);
    status.classList.toggle("working", kind === "busy");
    status.textContent = long;
    if (kind !== "busy" && kind !== "ready") button.revert = setTimeout(() => (status.textContent = ""), 4000);
  };
}

let prepared = null; // { id, file, link, title }

// The link a score was last shared with, kept with the score, while it still
// matches (same fingerprint) and has time to run on the relay.
// A stored score with the open score's live settings on top (tempo and the
// others' volume are only saved when a slider is let go).
// A score as stored: the open score is already in memory (its settings are
// kept in step as they're saved), so it isn't read again, photos and all.
const stored = async (id) => (id === current?.id ? current : db.get(id));
function liveEntry(entry) {
  if (!entry || entry.id !== current?.id) return entry;
  const live = { ...entry, tempo: Number($("tempo").value), others: Number($("others").value) };
  for (const k of ["title", "mine", "excluded", "manual", "markedStaff", "octave", "locked", "repeats", "playRepeats", "layout"]) if (current[k] !== undefined) live[k] = current[k];
  return live;
}

async function reusableLink(entry, key) {
  const kept = entry.shareLink;
  return kept && kept.key === (key ?? (await shareKey(entry))) && Date.now() - kept.at < LINK_REUSE_MS ? kept.link : null;
}
async function rememberLink(id, shareLink) {
  await db.update(id, { shareLink }).catch(() => {});
  if (current?.id === id) current.shareLink = shareLink;
  updateShareReady();
}

// Share buttons look "ready" when a tap will share at once (a kept link, or
// audio already made for these settings), and plain when it has to prepare.
async function updateShareReady() {
  if (!current) return;
  const entry = liveEntry(current);
  $("share-score").classList.toggle("ready", !!(entry && (await reusableLink(entry))));
  $("share-audio").classList.toggle("ready", !!preparedAudio && preparedAudio.key === audioKey());
}
async function shareScore(id, button, status, label) {
  if (!(await allowedToShare(id))) return;
  const say = shareReporter(button, status, label);
  button.disabled = true;
  try {
    // This share's own (`prepared` is whichever waits for its second tap:
    // another score shared meanwhile once sent its link in this one's place).
    let mine = prepared?.id === id ? prepared : null;
    if (!mine) {
      const entry = liveEntry(await stored(id));
      // (Only a score that has been read, every page: Share isn't offered on an unfinished one.)
      if (entry.pending || !entry.pages?.length || entry.pages.some((p) => !p)) throw new Error("only a score Partsong has read can be shared");
      const key = await shareKey(entry);
      // Unchanged since it was last shared: the same link, straight away.
      const kept = await reusableLink(entry, key);
      if (kept) mine = { id, link: kept, file: null, title: entry.title };
      else {
        say("busy", "Preparing to share…", "Preparing…");
        mine = { id, ...(await shareableScore(entry)), title: entry.title };
        if (mine.link) await rememberLink(id, { key, link: mine.link, at: Date.now() });
      }
    }
    if (!mine.link) {
      // No link: nothing is sent behind their back. Say why, and offer to try
      // again or to send the score as a PDF (which opens in Partsong too).
      if (prepared === mine) prepared = null;
      linkFailed(id, button, status, label, mine);
      return;
    }
    const how = await shareLink(mine.link, mine.title);
    if (how === "shared" || how === "downloaded" || how === "copied") {
      track("share");
      firstShare();
    }
    if (how === "retry") prepared = mine; // kept for the tap that shares it
    else if (prepared === mine) prepared = null;
    if (how === "retry") say("ready", "Ready to share: tap again.", "Ready to share");
    else if (how === "cancelled") say("idle", "");
    else if (how === "copied") say("done", "Name and link copied: paste them into a message.", "Link copied ✓");
    else if (how === "downloaded") say("done", "Saved to Downloads.", "Saved ✓");
    else say("done", "Shared.", "Shared ✓");
  } catch (e) {
    prepared = null;
    say("error", `Couldn't share: ${e.message}`);
  } finally {
    button.disabled = false;
  }
}

$("share").onclick = () => current && openPane("share"); // (the same choices wherever Share is tapped)

// Partsong itself, from the home screen and About: the share sheet on
// phones, the link copied on computers. Said on the button for a moment.
const APP_LINK = LINK_BASE;
for (const b of document.querySelectorAll(".share-app")) {
  const label = b.textContent; // once: a tap within the 4 s would take the message for it
  b.onclick = async () => {
    clearTimeout(b.revert);
    b.disabled = true; // the share sheet open: a second tap would copy as well
    let how;
    try {
      how = await shareLink(APP_LINK, "Partsong – practise your part in choral music");
      // Refused straight after the tap (not a tap that ran out, as a score's
      // link can): sharing is blocked here, so copy instead of "tap again" for ever.
      if (how === "retry" && navigator.userActivation?.isActive) { await navigator.clipboard.writeText(APP_LINK); how = "copied"; }
    } catch { how = "failed"; }
    b.disabled = false;
    if (how === "shared" || how === "copied") track(`share-app: ${how}`);
    b.textContent = { copied: "Link copied ✓", shared: "Shared ✓", retry: "Tap again to share", failed: "Couldn't share: the address is partsong.app" }[how] ?? label;
    if (how !== "retry") b.revert = setTimeout(() => (b.textContent = label), 4000);
  };
}

// A link couldn't be made: the reason, with Try again and Send as a PDF
// instead, until one is tapped (it doesn't fade like other share messages).
function linkFailed(id, button, status, label, { file, title, why }) {
  clearTimeout(button.revert);
  if (label) button.textContent = label;
  const choice = (text, onclick) => Object.assign(document.createElement("button"), { className: "link", textContent: text, onclick });
  const again = choice("Try again", () => {
    status.replaceChildren();
    shareScore(id, button, status, label);
  });
  const pdf = choice("Send as a PDF instead", async () => {
    const how = await shareFile(file, title);
    if (how === "shared" || how === "downloaded") {
      track("share-pdf");
      firstShare();
    }
    // The phone refused the share sheet (too long since the tap): tap again.
    if (how === "retry") return status.replaceChildren("Ready to share: tap again. ", pdf);
    status.replaceChildren(
      how === "downloaded" ? "PDF saved to Downloads: send that file, which opens in Partsong." : how === "shared" ? "Sent as a PDF." : "",
    );
  });
  status.replaceChildren(`Couldn't make a link: ${why ?? "the link service didn't respond"}. `, again, " · ", pdf);
}

// An audio file of the whole piece as Play plays it (repeats, your part, the others'
// volume, sound, tempo and pitch), rendered offline, to share: e.g. for
// someone to learn their part from on the way to rehearsal. The share sheet
// only opens within a few seconds of a tap, and rendering can take longer on a
// phone; then the file is kept ("Ready to share: tap again") until anything
// that's heard changes.
const SHARE_AUDIO = "Send a recording of my part";
// Start to finish, whatever bars Play is set to.
const wholeSegments = () => playSegments([1, score.measures.length]);
const SHARE_SCORE = "Send a link to another singer";
const EXPORT_PDF = "Save as a PDF file";
let preparedAudio = null; // { key, file, part }
function audioKey() {
  return JSON.stringify([current?.id, wholeSegments(), current.mine, current.manual, current.excluded, current.octave, othersGain, $("instrument").value, $("tempo").value]);
}
// A prepared file that no longer matches the settings is dropped.
function updateAudioButton(checkLink = true) {
  if (preparedAudio && preparedAudio.key !== audioKey()) {
    preparedAudio = null;
    clearTimeout($("share-audio").revert);
    $("share-audio").textContent = SHARE_AUDIO;
    $("share-audio").classList.remove("ready");
  }
  if (checkLink) updateShareReady();
}
$("share-audio").onclick = async () => {
  const entry = current;
  if (!entry || !(await allowedToShare(entry.id))) return;
  const button = $("share-audio");
  const say = shareReporter(button, null, SHARE_AUDIO);
  button.disabled = true;
  try {
    const key = audioKey();
    if (preparedAudio?.key !== key) {
      say("busy", "Preparing to share…", "Preparing…");
      const part = hasMarks() ? "my part" : (score.lines[current.mine]?.label ?? "part");
      const renderer = new Player(score);
      renderer.mix = player.mix;
      renderer.bpm = Number($("tempo").value);
      renderer.instrument = $("instrument").value;
      const name = `${current.title} - ${part}`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
      const file = await audioFile(await renderer.render(wholeSegments(), AUDIO_RATE), name);
      // Another score was opened while it was made: not that one's recording (it once went out under its title).
      if (current !== entry) return;
      preparedAudio = { key, part, file };
      button.classList.add("ready");
    }
    const how = await shareFile(preparedAudio.file, `${current.title} (${preparedAudio.part})`);
    if (how === "shared" || how === "downloaded") track("share-audio");
    track(`share-audio (${deviceTag}): ${how}`);
    if (how === "retry") say("ready", "", "Ready to share");
    else if (how === "cancelled") say("idle", "");
    else say("done", "", how === "downloaded" ? "Saved ✓" : "Shared ✓");
  } catch (e) {
    preparedAudio = null;
    say("error", `Couldn't make the audio: ${e.message}`);
  } finally {
    button.disabled = false;
  }
};

// The same link share as the icon by the title.
$("share-score").onclick = () => current && shareScore(current.id, $("share-score"), $("panel-share-status"), SHARE_SCORE);

// The score as a .partsong.pdf (pages, with the score inside): a copy to keep,
// print or send that doesn't expire. Kept while unchanged if the share sheet
// needs a fresh tap.
let preparedPdf = null; // { key, file }
$("export-pdf").onclick = async () => {
  if (!current || !(await allowedToShare(current.id))) return;
  const button = $("export-pdf");
  const say = shareReporter(button, null, EXPORT_PDF);
  button.disabled = true;
  try {
    const entry = liveEntry(current);
    const key = `${entry.id} ${await shareKey(entry)}`;
    if (preparedPdf?.key !== key) {
      say("busy", "", "Preparing…");
      preparedPdf = { key, file: await scoreFile(entry) };
    }
    const how = await shareFile(preparedPdf.file, entry.title);
    if (how === "shared" || how === "downloaded") track("export-pdf");
    if (how !== "retry") preparedPdf = null;
    if (how === "retry") say("ready", "", "Ready: tap again");
    else if (how === "cancelled") say("idle", "");
    else say("done", "", how === "downloaded" ? "Saved ✓" : "Done ✓");
  } catch (e) {
    preparedPdf = null;
    say("error", `Couldn't make the PDF: ${e.message}`);
  } finally {
    button.disabled = false;
  }
};

// A copy of a score (photos, music, marks, settings), unlocked and named
// "Title (2)", added to the list (rename it when you open it), e.g. to mark up
// first and second sopranos as separate scores.
async function copyScore(id) {
  const original = await db.get(id);
  const copy = await asNewScore({ ...original, id: crypto.randomUUID(), created: Date.now(), locked: false });
  await db.put(copy);
  await renderLibrary();
  document.querySelector(`#library li[data-id="${copy.id}"]`)?.classList.add("just-added");
  $("library-status").textContent = `Copied as “${copy.title}”. Open it to rename.`;
  clearTimeout(shareScore.timer);
  shareScore.timer = setTimeout(() => ($("library-status").textContent = ""), 5000);
}

// A score shared by link (#s=<id>.<key>): fetched from the relay and
// decrypted, then offered like any other. If the relay can't supply it, say
// what to do: try again, or ask for it again (a link lasts a month).
// pasted: the link's part after the #, from Copy all your scores (not the address bar).
async function receiveFromRelay(pasted) {
  track("receive: link");
  firstStep("shared link opened"); // (do shares bring newcomers?)
  const fragment = pasted ?? location.hash.slice(1);
  if (!pasted) history.replaceState(null, "", location.pathname);
  $("library-status").textContent = "Fetching…";
  let entry = null;
  let failure = "";
  for (let attempt = 0; attempt < 2 && !entry && !failure.includes("404"); attempt++) {
    entry = await entryFromRelay(fragment).catch((e) => ((failure = e.message), null));
    if (!entry && !attempt) await new Promise((r) => setTimeout(r, 3000));
  }
  $("library-status").textContent = "";
  if (entry) {
    if (!entry.backup) entry.receivedLink = `${APP_LINK}#${fragment}`; // (to report it by: This score, Report this shared score)
    offerImport(entry, undefined, !pasted); // (a tapped link: someone new hears it first)
  } else track(`receive-failed (${deviceTag}): ${failure.includes("404") ? "link expired" : "couldn't fetch"}`);
  if (!entry)
    showNotice(
      failure.includes("404")
        ? "This link has expired (links last a month). Ask for the score to be shared again."
        : "Couldn't fetch this score just now. Check your connection and tap the link again.",
    );
}

// A score saved as Share does (a .partsong.pdf) at an address in the link
// (#url=scores/ave-verum.partsong.pdf, or a full https address): fetched and
// offered like a shared link. One of Partsong's own (on this site) opens for
// someone new as a link does; one from another site (only where that site lets
// pages fetch it) is always asked about. Only a read score is taken (offerImport).
const MOST_URL_BYTES = 80e6;
async function receiveFromUrl() {
  const raw = decodeURIComponent(location.hash.slice("#url=".length));
  history.replaceState(null, "", location.pathname);
  // The apps carry the pages but not their scores: a page's own address is partsong.app's.
  let url = null;
  try {
    url = new URL(raw, NATIVE ? "https://partsong.app/" : location.href);
  } catch {}
  if (!url || (url.protocol !== "https:" && url.origin !== location.origin)) {
    showNotice("This link doesn't point to a score Partsong can open.");
    return;
  }
  const own = url.origin === location.origin || (NATIVE && url.origin === "https://partsong.app");
  track(`receive: url${own ? ` ${url.pathname}` : " (another site)"}`);
  firstStep("score link opened");
  $("library-status").textContent = "Fetching…";
  let entry = null;
  try {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(String(res.status));
    if (Number(res.headers.get("content-length")) > MOST_URL_BYTES) throw new Error("too big");
    const blob = await res.blob();
    if (blob.size > MOST_URL_BYTES) throw new Error("too big");
    const name = url.pathname.split("/").pop() || "score.pdf";
    entry = await readScoreFile(new File([blob], name, { type: "application/pdf" }));
  } catch (e) {
    track(`receive-failed (${deviceTag}): url ${e.message === "404" ? "not found" : "couldn't fetch"}`);
  }
  $("library-status").textContent = "";
  if (entry) offerImport(entry, undefined, own);
  else showNotice("Couldn't open the score at this link. Check your connection and tap it again.");
}

// A score handed over by an older .partsong.html file opened in the browser (from
// WhatsApp, email…): carried in the link itself (#import=…, without photos)
// and, with &receive, posted in full by the page that opened us when it can
// (an installed app opened from the link has no way back to that page). Older
// files sent only #receive. Always asks first, since any page could try this.
async function receiveFromPage() {
  track("receive: old file");
  const hash = location.hash;
  history.replaceState(null, "", location.pathname);
  let entry = null;
  try {
    const [, payload, receive] = hash.match(/^#import=([\w-]+)(&receive)?/) ?? [];
    // Files from before the link carried the score: nothing to fall back on.
    if (hash === "#receive" && !window.opener) throw new Error("it was sent from an older version of Partsong. Ask for it to be shared again");
    if ((receive || hash === "#receive") && window.opener) {
      const json = await fromOpener().catch(() => null);
      if (json) entry = parseScoreFile(json);
    }
    if (!entry && payload) entry = await entryFromLink(payload);
    if (!entry) throw new Error("the score didn't arrive");
  } catch (e) {
    track(`receive-failed (${deviceTag}): old file`);
    showError(`Couldn't open the shared score: ${e.message}`);
  }
  if (entry?.photosLeftOut) {
    track(`receive-failed (${deviceTag}): old file without photos`);
    // Only the music came through the link (the installed app can't reach the
    // file's page): don't add a copy without its photos.
    showNotice(
      `“${entry.title}” has photos of its pages, which can't come across this way. ` +
        "Go back to the message, press and hold the file, tap Share and choose Partsong.",
    );
  } else if (entry) offerImport(entry);
}

// The card that asks or says something about a score that arrived (a link, a
// file): brought into view, since it sits below the top of the home screen
// (on a phone it was shown out of sight, and nothing seemed to happen).
function showOffer() {
  $("import-offer").hidden = false;
  $("import-remove").hidden = true; // (offerRemoval shows it, for a score's link where reports are looked at)
  requestAnimationFrame(() => $("import-offer").scrollIntoView({ behavior: SMOOTH, block: "center" }));
}
function showNotice(text) {
  $("import-question").textContent = text;
  $("import-yes").hidden = true;
  $("import-no").textContent = "OK";
  $("import-no").onclick = () => ($("import-offer").hidden = true);
  showOffer();
}

// The full score (with photos) posted by the .partsong.html page that opened us.
function fromOpener() {
  return new Promise((resolve, reject) => {
    addEventListener("message", (e) => {
      if (e.source !== window.opener || e.data?.type !== "partsong-score") return;
      clearInterval(ping);
      resolve(e.data.json);
    });
    const ping = setInterval(() => window.opener?.postMessage("partsong-ready", "*"), 250);
    setTimeout(() => {
      clearInterval(ping);
      reject(new Error("the score didn't arrive"));
    }, 8000);
  });
}

// Where problem reports are looked at (this device has the team's code:
// reportsSwitch), a score that came by a link can be removed from the link
// service, for one that was reported: the link then says it has expired.
// Copies already added on other devices stay. Two taps: there's no undoing it.
function offerRemoval(entry, done) {
  let code = "";
  try {
    code = localStorage.getItem("partsong.reports") ?? "";
  } catch {}
  const id = /#s=([\w-]{22})\./.exec(entry.receivedLink ?? "")?.[1];
  const button = $("import-remove");
  button.hidden = !id || code.length < 8; // (not "1": set by hand before the code was kept)
  button.textContent = "Remove shared copy";
  let sure = false;
  button.onclick = async () => {
    if (!sure) return (sure = true), (button.textContent = "Remove for good? Tap again");
    button.disabled = true;
    // (A string body is text/plain: a "simple" request, with no preflight.)
    const status = await fetch(relayUrl() + "/remove", { method: "POST", body: JSON.stringify({ id, code }), signal: AbortSignal.timeout(20000) }).then((r) => r.status, () => 0);
    button.disabled = false;
    if (status !== 200 && status !== 410) return (sure = false), (button.textContent = `Couldn't remove it (${status || "no answer"}). Try again`);
    fetch(`${relayUrl()}/s/${id}`, { cache: "reload" }).catch(() => {}); // (so this browser's kept copy goes too: the link says expired here as elsewhere)
    $("import-offer").hidden = true;
    done();
    toast(status === 200 ? "Shared copy removed: its link now says it has expired." : "It had already gone.");
  };
}

// done() runs once the question is answered either way; if it returns false
// the score is no longer on offer (another window took it).
// A score Partsong has read: every page with its music, and no photo without a page.
const isReadScore = (entry) => entry.pages.length > 0 && entry.pages.every((p) => typeof p === "string" && p.trim()) && (entry.images?.length ?? 0) <= entry.pages.length;
async function offerImport(entry, done = () => {}, byLink = false) {
  if (entry.backup) return offerBackup(entry, done);
  // Only a score Partsong has read is taken (a link or file made some other
  // way could carry anything). Pages sent with a problem report haven't been
  // read, and their link could be passed to anyone: they open only where
  // reports are looked at (localStorage partsong.reports, set by hand).
  const unread = !entry.pages.length && entry.images?.length > 0;
  let reports = false;
  try {
    reports = !!localStorage.getItem("partsong.reports");
  } catch {}
  if (unread ? !reports : !isReadScore(entry)) {
    track(`receive-refused: ${unread ? "report pages" : "not a read score"}`);
    showNotice(unread ? "These are pages sent with a problem report. Only Partsong's team can open them." : "This isn't a score that Partsong has read, so it can't be opened.");
    done();
    return;
  }
  // Pages sent with a problem report (no music read yet): a new scan of them.
  if (!entry.pages.length && entry.images?.length) {
    const n = entry.images.length === 1 ? "page" : `${entry.images.length} pages`;
    $("import-question").textContent = `Open the ${n} from this problem report as a new scan?`;
    $("import-yes").hidden = false;
    $("import-no").textContent = "Cancel";
    showOffer();
    offerRemoval(entry, done);
    $("import-yes").onclick = async () => {
      $("import-offer").hidden = true;
      await done();
      if (!busyReading()) loadScan(entry.images, [], null, null, entry.title);
    };
    $("import-no").onclick = () => {
      $("import-offer").hidden = true;
      done();
    };
    return;
  }
  // Someone new to Partsong (no scores here yet, in a browser) sent a link: the score opens
  // straight away, to be heard first, without a question. (The apps still ask.)
  if (byLink && !NATIVE && !reports && !(await db.list().catch(() => [null])).filter((e) => !e?.sample).length) { // (a heard sample isn't a score of theirs)
    track("receive: opened for a newcomer");
    offerAfterShare = PHONE_WEB;
    if ((await done()) === false) return;
    await importScore(entry, true);
    return;
  }
  await asNewScore(entry);
  const pages = `${entry.pages.length} page${entry.pages.length === 1 ? "" : "s"}`;
  $("import-question").textContent = `Add “${entry.title}” (${pages}) to your scores?`;
  $("import-yes").hidden = false;
  $("import-no").textContent = "Cancel";
  showOffer();
  offerRemoval(entry, done);
  $("import-yes").onclick = async () => {
    $("import-offer").hidden = true;
    if ((await done()) === false) return;
    await importScore(entry, true);
  };
  $("import-no").onclick = () => {
    $("import-offer").hidden = true;
    track("receive-cancelled");
    done();
  };
}

// A backup of many scores (Copy all your scores, on another device or
// an earlier day), by its link or its file: asked once for them all. A score
// already here (the same one: its id) is left as it is, never overwritten, so
// a backup can be opened twice; the rest are added, one at a time (a big
// backup's photos are never in memory together).
async function offerBackup({ backup }, done = () => {}) {
  track("receive: backup");
  if (!backup.length) {
    showNotice("This backup has no scores in it.");
    done();
    return;
  }
  $("import-question").textContent = `Add the ${plural(backup.length, "score")} in this backup to your scores? Any that are already here are left as they are.`;
  $("import-yes").hidden = false;
  $("import-no").textContent = "Cancel";
  showOffer();
  $("import-yes").onclick = async () => {
    $("import-offer").hidden = true;
    if ((await done()) === false) return;
    // added; already here; not a score Partsong has read; didn't arrive (the
    // connection, for a link: opening it again fetches those).
    let added = 0, here = 0, refused = 0, missed = 0;
    try {
      // What's here, looked up once (each look walks every score, photos and all).
      const lib = await db.list();
      const ids = new Set(lib.map((e) => e.id));
      const titles = new Set(lib.map((e) => e.title));
      for (const [i, read] of backup.entries()) {
        $("library-status").textContent = `Adding score ${i + 1} of ${backup.length}…`;
        let entry;
        try {
          entry = await read().catch(async () => (await new Promise((r) => setTimeout(r, 2000)), read()));
        } catch {
          missed++;
          continue;
        }
        if (!entry || !isReadScore(entry)) refused++;
        else if (ids.has(entry.id)) here++;
        else {
          const base = entry.title;
          for (let n = 2; titles.has(entry.title); n++) entry.title = `${base} (${n})`; // (as asNewScore)
          await db.put(entry);
          ids.add(entry.id);
          titles.add(entry.title);
          added++;
        }
      }
    } catch (e) {
      showError(`Couldn't add every score from the backup: ${e.message}`);
    }
    track(`backup-added: ${added ? (here || refused || missed ? "some" : "all") : "none"}`);
    await renderLibrary();
    $("library-status").textContent = [
      `Added ${plural(added, "score")}.`,
      here ? `${here} ${here === 1 ? "was" : "were"} already here.` : "",
      refused ? `${refused} couldn't be opened.` : "",
      missed ? `${missed} didn't arrive: open the backup again to add ${missed === 1 ? "it" : "them"}.` : "",
    ].filter(Boolean).join(" ");
    const said = $("library-status").textContent;
    if (!missed) setTimeout(() => $("library-status").textContent === said && ($("library-status").textContent = ""), 15000);
  };
  $("import-no").onclick = () => {
    $("import-offer").hidden = true;
    track("receive-cancelled");
    done();
  };
}

// ---------- Copy all your scores to or from here ----------
// Every score Partsong has read, to the singer's other device and from it.
// To: each score goes to the relay, sealed (share.js, backupLink), and the
// card then shows the link and, for where a tapped link opens the wrong
// Partsong (the browser, not the app or the home-screen one), the same thing
// as a code to paste: the link's part after #s=. From: that link or code
// pasted in here, which fetches them as a tapped link does. Or as a file
// (backupFile), which is also the copy to keep, and the only way past what a
// link carries. The card is there with no scores too: a new device starts so.
const inBackup = (e) => !e.pending && e.nPages > 0 && e.nDone === e.nPages;
const own = (e) => inBackup(e) && !e.sample; // (the app offer: the singer's own scores, not a sample)
let backupMade = null; // { ids: the scores, file: the backup file, link, sending: backupLink's state }, while the card is open
async function openBackup() {
  const lib = await db.list().catch(() => []);
  const n = lib.filter(inBackup).length;
  const unread = lib.length - n;
  $("backup-what").textContent = n
    ? `${n === 1 ? "Your score" : `All ${n} of your scores`}, with ${n === 1 ? "its" : "their"} pages and settings, to another phone or computer, or from one to here.${unread ? ` (Not the ${unread === 1 ? "one" : unread} still to be read.)` : ""}`
    : "There are no scores here yet. To bring yours from another phone or computer, make a link and a code there, and paste either below.";
  $("backup-to").hidden = $("backup-keep").hidden = !n;
  $("backup-max").textContent = Math.round(backupMax() / 1e6);
  for (const id of ["backup-status", "backup-file-status", "backup-paste-status", "backup-copied"]) {
    $(id).replaceChildren();
    $(id).classList.remove("working");
  }
  $("backup-made").hidden = $("backup-progress").hidden = true;
  $("backup-paste").value = "";
  for (const b of [$("backup-link"), $("backup-file")]) b.disabled = false;
  // (Which scores: settled now, so a second tap, carrying on a failed upload, means the same ones.)
  backupMade = { ids: lib.filter(inBackup).map((e) => e.id), sending: {} };
  $("backup").hidden = false;
  history.pushState({ ...history.state, backup: true }, "");
}
$("backup-open").onclick = openBackup;
function closeBackup(nav = true) {
  $("backup").hidden = true;
  backupMade = null;
  if (nav && history.state?.backup) history.back();
}
$("backup-close").onclick = () => closeBackup();
async function sendBackup(byLink) {
  const buttons = [$("backup-link"), $("backup-file")];
  const status = $(byLink ? "backup-status" : "backup-file-status");
  const bar = $("backup-progress");
  const mine = backupMade;
  // Closed (or closed and opened again) meanwhile: this run stops at its next
  // score, says nothing, and never opens the share sheet.
  const closed = () => backupMade !== mine;
  const say = (text, working = false) => {
    if (closed()) return;
    status.classList.toggle("working", working);
    status.textContent = text;
    if (!working) bar.hidden = true;
  };
  // The counter: which score of how many, and (for the link) a bar of how far.
  const busy = (text, far) => {
    if (closed()) throw new Error("closed");
    say(text, true);
    bar.hidden = far === undefined;
    if (far !== undefined) bar.value = far;
  };
  for (const b of buttons) b.disabled = true;
  let lock = null;
  try {
    const n = mine.ids.length;
    const entries = mine.ids.map((id) => () => db.get(id));
    if (byLink) {
      if (!mine.link) {
        // A phone stops the upload when Partsong goes to the background (another
        // app, or the screen off): the screen is kept on, and an upload that
        // failed while away carries on from where it was once Partsong is back.
        lock = await navigator.wakeLock?.request("screen").catch(() => null);
        let away, made;
        // (A lock is dropped whenever the page is hidden: taken again each time it's back.)
        const noteAway = async () => {
          if (document.visibilityState !== "visible") away = true;
          else lock = await navigator.wakeLock?.request("screen").catch(() => null);
        };
        document.addEventListener("visibilitychange", noteAway);
        try {
          for (;;) {
            away = document.visibilityState !== "visible";
            made = await backupLink(entries, busy, mine.sending, {
              // A score's own link (as Share keeps it): reused while it matches and has a month to run.
              kept: async (e) => (await reusableLink(e))?.split("#s=")[1] ?? null,
              keep: async (e, link) => rememberLink(e.id, { key: await shareKey(e), link, at: Date.now() }),
            });
            if (made.link || made.tooBig || !away) break;
            if (closed()) return;
            track("backup: away");
            if (document.visibilityState !== "visible") await new Promise((back) => document.addEventListener("visibilitychange", function seen() { if (document.visibilityState === "visible") { document.removeEventListener("visibilitychange", seen); back(); } }));
            await new Promise((r) => setTimeout(r, 1500)); // (the connection takes a moment to come back)
            if (closed()) return;
          }
        } finally {
          document.removeEventListener("visibilitychange", noteAway);
        }
        const { link, tooBig, why } = made;
        if (tooBig) {
          track("backup-too-big");
          return say(`${why[0].toUpperCase()}${why.slice(1)}. Save a backup file instead, and open it on the other device with Open PDF.`);
        }
        if (!link) return say(`Couldn't make a link: ${why ?? "the link service didn't respond"}. Tap again to carry on, or save a backup file instead.`);
        mine.link = link;
        track("backup: link");
      }
      if (closed()) return;
      say("");
      $("backup-url").value = mine.link;
      $("backup-code").value = mine.link.split("#s=")[1];
      $("backup-url-send").hidden = !isMobile();
      $("backup-made").hidden = false;
      return;
    }
    mine.file ??= await backupFile(entries, (i) => busy(`Preparing score ${i + 1} of ${n}…`));
    if (closed()) return;
    const how = await shareFile(mine.file, `My Partsong scores (${n})`);
    if (how === "shared" || how === "downloaded") track("backup: file");
    say(how === "retry" ? "Ready: tap again." : how === "cancelled" ? "" : how === "downloaded" ? `Saved to Downloads as “${mine.file.name}”.` : "Done.");
  } catch (e) {
    say(`Couldn't ${byLink ? "make the link" : "make the backup"}: ${e.message}`);
  } finally {
    lock?.release().catch(() => {});
    if (!closed()) for (const b of buttons) b.disabled = false;
  }
}
$("backup-link").onclick = () => sendBackup(true);
$("backup-file").onclick = () => sendBackup(false);
// The link and the code: copied, or (a phone) the link sent by the share sheet.
// Where copying is refused, they're there to select and copy by hand.
for (const [button, field, what] of [["backup-url-copy", "backup-url", "Link"], ["backup-code-copy", "backup-code", "Code"]]) {
  $(button).onclick = async () => {
    $(field).select();
    const ok = await navigator.clipboard.writeText($(field).value).then(() => true, () => false);
    $("backup-copied").textContent = ok ? `${what} copied.` : `Couldn't copy: press and hold the ${what.toLowerCase()} to copy it.`;
  };
}
$("backup-url-send").onclick = async () => {
  const how = await shareLink($("backup-url").value, `My Partsong scores (${backupMade?.ids.length ?? ""})`).catch(() => "");
  $("backup-copied").textContent = how === "shared" ? "Sent." : how === "copied" ? "Link copied." : "";
};
// From another device: its link or its code (or the whole message they came in).
$("backup-paste-form").onsubmit = (e) => {
  e.preventDefault();
  const [, id, key] = /([\w-]{22})\.([\w-]{43})(?![\w-])/.exec($("backup-paste").value) ?? [];
  if (!id) return void ($("backup-paste-status").textContent = "That isn't a Partsong link or code. Copy the whole of it on the other device and paste it here.");
  track("open: pasted link");
  closeBackup();
  receiveFromRelay(`s=${id}.${key}`);
};

// Files shared to the installed app arrive via the service worker's inbox.
// A score file asks first, as from its page's link, and stays in the inbox
// until answered: Android can launch the app twice for one share, and the
// second launch reloads the page.
// False when there's nothing to open. Loud: just launched by a share, so a
// failure to look is said (the singer is waiting for the file).
async function openInbox(loud = false) {
  let cache, keys;
  try {
    cache = await caches.open("partscanner-inbox");
    keys = await cache.keys();
  } catch (e) {
    if (loud) throw e;
    // Safari can fail just looking, on waking after hours in the background
    // ("TypeError: Internal error", iPhone, 30 Nov). A shared file stays in the
    // inbox for the next look, so this isn't shown to the singer.
    remember(recentErrors, `Couldn't look for shared files: ${e.message}`, 10);
    // Counted once a visit, to see whether this was the iPhone's "Internal error".
    if (!openInbox.failed) track(`inbox-look-failed (${deviceTag}): ${e.message}`);
    openInbox.failed = true;
    return false;
  }
  if (!keys.length) return false;
  const scans = [];
  const others = [];
  let waiting = false;
  for (const req of keys) {
    const res = await cache.match(req);
    const name = decodeURIComponent(res.headers.get("x-name") || "shared");
    const f = new File([await res.blob()], name, { type: res.headers.get("content-type") || "" });
    const shared = await readScoreFile(f).catch(() => null);
    if (shared) {
      track("receive: file");
      await offerImport(shared, () => cache.delete(req));
      continue;
    }
    // Pages to read wait in the inbox while another score is being read.
    if (reading && (f.type.startsWith("image/") || (await isPdf(f)))) {
      waiting = true;
      continue;
    }
    if (!(await cache.delete(req))) continue; // another window took it
    if (f.type.startsWith("image/") || (await isPdf(f))) scans.push(f);
    else others.push(f);
  }
  if (others.length) await openFiles(others);
  if (waiting) busyReading();
  if (scans.length && !busyReading()) {
    loadScan();
    await addFiles(scans);
  }
}

// A share can land after the page has looked (see above), or while it's in
// the background: look again when told, and when it comes back to the screen.
navigator.serviceWorker?.addEventListener("message", (e) => e.data?.type === "inbox" && openInbox());
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && "caches" in window && openInbox());

// ---------- practice ----------

let player;
let playTracked = false; // count the first play of each opened score only
let current; // library entry
let score;

// How bars are lined up across parts. Marks and repeat starts are saved by
// system and bar number, so a score saved under an earlier layout has them
// moved to the system or bar in the same place on its page (layout 2: bars
// lined up system by system, which can drop a misread extra bar or system).
// Layout 3: a pair of staves read as one goes back on two, which can change
// the parts, so the saved part choices (line ids) move to the same music.
// Layout 4: the parts are numbered from the top, by staff or by voice
// (score.js numberParts), which can merge and reorder them: the same again.
// Layout 5: a part short of bars in a system is filled (score.js alignSegment),
// which can change where systems break: marks keyed by system move with them.
// Layout 6: a staff the reader made up goes (score.js inventedStaves), and with
// it a line of music or a part that was nothing else.
const LAYOUT = 6;
// The score as an earlier layout (2 or later) had it.
const builtAs = (entry, was) => buildScore(entry.pages.map((x) => parsePage(x, { restaff: was >= 3, invented: true })), { numbers: was >= 4, fillShort: was >= 5 });
function migrateLayout(entry) {
  const was = entry.layout ?? 1;
  if (was >= LAYOUT) return;
  entry.layout = LAYOUT;
  const refs = [entry.manual, entry.markedStaff, entry.repeats].some((o) => o && Object.keys(o).length);
  if (refs) {
    const old = was < 2
      ? buildScore(entry.pages.map((x) => parsePage(x, { restaff: false, invented: true })), { legacyAlign: true })
      : builtAs(entry, was);
    // (Since layout 2, systems and bars stay put unless a short part was filled or an invented staff went.)
    const same = was >= 2 && old.measures.length === score.measures.length && old.systems.length === score.systems.length
      && old.systems.every((x, i) => x.page === score.systems[i].page && x.bars.length === score.systems[i].bars.length);
    if (!same) {
      const sys = placeMap(old.systems, score.systems);
      const bar = placeMap(old.measures, score.measures);
      const move = (o, key, value = (v) => v) => {
        if (!o) return o;
        // Larger old systems last, so a misread one-bar system doesn't win.
        const keys = Object.keys(o).sort((a, b) => (old.systems[a]?.bars.length ?? 0) - (old.systems[b]?.bars.length ?? 0));
        return Object.fromEntries(keys.map((k) => [key(k), value(o[k])]).filter(([k]) => k != null));
      };
      entry.manual = move(entry.manual, (k) => sys.get(Number(k)));
      entry.markedStaff = move(entry.markedStaff, (k) => sys.get(Number(k)));
      // repeats: bar number (1-based) -> bar it goes back to (1-based)
      const barNo = (n) => { const i = bar.get(Number(n) - 1); return i == null ? null : i + 1; };
      entry.repeats = entry.repeats && Object.fromEntries(Object.entries(entry.repeats).map(([k, v]) => [barNo(k), barNo(v) ?? v]).filter(([k]) => k != null));
    }
  }
  moveLines(entry, was); // after the marks have moved to this layout's systems
  updateEntry(entry.id, { layout: entry.layout, manual: entry.manual, markedStaff: entry.markedStaff, repeats: entry.repeats, mine: entry.mine, excluded: entry.excluded }, true);
}

// Saved part choices (your part, parts switched off, marks) are line ids:
// re-point each at the line now holding most of its notes, and each mark's
// staff at the staff that line is on in that system, nearest the old one.
function moveLines(entry, was) {
  const used = entry.mine != null || entry.excluded?.length || Object.keys(entry.manual ?? {}).length;
  if (!used) return;
  const old = builtAs(entry, was);
  const sig = (s) => JSON.stringify(s.lines.map((l) => [l.label, l.staffKey, l.voice, l.notes.length]));
  if (sig(old) === sig(score)) return;
  // The same note in both: by its place on the page, or in its bar where an
  // earlier layout placed notes otherwise. (Not by its time: a bar gone moves
  // all after it. Nor by its octave: with a made-up part gone, the third of
  // four voices is a tenor, played an octave lower.)
  const same = (s) => (n) => {
    if (was >= 3 && n.pos) return `${n.pos.page}:${n.pos.x},${n.pos.y}:${n.midi % 12}`;
    const bar = s.measures.findLast((m) => m.start <= n.t + 1e-6);
    return `${bar.sheet}/${bar.sheetBar}/${(n.t - bar.start).toFixed(3)}:${n.midi}`;
  };
  const notes = score.lines.map((l) => new Set(l.notes.map(same(score))));
  const line = (id) => {
    const from = old.lines[id];
    if (!from) return id;
    const keys = from.notes.map(same(old));
    let best = null;
    let most = 0;
    notes.forEach((set, j) => {
      const n = keys.filter((x) => set.has(x)).length;
      if (n > most || (n === most && n && score.lines[j].label === from.label)) [best, most] = [j, n];
    });
    return best; // (null: none of its music is left, a staff made up)
  };
  if (entry.mine != null) entry.mine = line(entry.mine);
  if (entry.excluded) entry.excluded = [...new Set(entry.excluded.map(line))].filter((id) => id != null);
  if (!entry.manual) return;
  const markedStaff = {};
  const before = placeMap(score.systems, old.systems); // (the marks are on this layout's systems by now)
  entry.manual = Object.fromEntries(
    Object.entries(entry.manual).map(([sys, id]) => {
      const to = line(id);
      const staves = old.systems[before.get(Number(sys))]?.staves;
      const was = staves?.find((st) => st.key === entry.markedStaff?.[sys]) ?? staves?.find((st) => st.lines.includes(id));
      const mid = was && (was.y0 + was.y1) / 2;
      const staff = score.systems[sys]?.staves
        .filter((st) => st.lines.includes(to))
        .sort((a, b) => (mid == null ? 0 : Math.abs((a.y0 + a.y1) / 2 - mid) - Math.abs((b.y0 + b.y1) / 2 - mid)))[0];
      if (staff) markedStaff[sys] = staff.key;
      return [sys, to];
    }).filter(([, to]) => to != null),
  );
  entry.markedStaff = markedStaff;
}

// A score read again: the reader may find other systems, staves and lines, so
// what was chosen moves to what's in the same place on the page: marks to the
// same staff, your part to the line now on most of its staves, repeats to the
// same bar. (On a new photo of a page nothing is where it was: the same
// system, staff and bar, counted, where there are as many.) pages: the scan's.
// Returns how many lines of music are left without a mark, if none was before,
// and how many repeats couldn't be placed.
function moveChoices(entry, oldPages, pages) {
  if (entry.mine == null && !Object.keys(entry.manual ?? {}).length && !Object.keys(entry.repeats ?? {}).length) return { unmarked: 0, repeats: 0 };
  const build = (xmls) => buildScore(xmls.map((x) => parsePage(x)));
  const old = build(oldPages);
  const now = build(entry.pages);
  const manual = entry.manual ?? {};
  const wasMarked = old.systems.every((s) => manual[s.index] != null);
  const mid = (st) => (st.y0 + st.y1) / 2;
  const onPage = (score, p) => score.systems.filter((s) => s.page === p);
  const across = (a, b) => (a && b ? Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) : 0);
  // Each new system's staves with the old system and staff in the same place.
  const pairs = now.systems.map((sys) => {
    const p = pages[sys.page];
    if (p?.was == null) return [];
    const olds = onPage(old, p.was);
    if (p.retaken || p.blob !== p.first) {
      const from = olds[onPage(now, sys.page).indexOf(sys)];
      return olds.length === onPage(now, sys.page).length && from.staves.length === sys.staves.length ? sys.staves.map((staff, i) => ({ staff, from, was: from.staves[i] })) : [];
    }
    // (A staff out of place, its outline read differently: counted, where the line has as many.)
    const down = (a) => (a.box && sys.box ? Math.min(a.box.y1, sys.box.y1) - Math.max(a.box.y0, sys.box.y0) : 0);
    const line = olds.filter((a) => across(a.box, sys.box) > 0 && down(a) > 0).sort((a, b) => down(b) - down(a))[0];
    return sys.staves.flatMap((staff, i) => {
      const near = olds.filter((from) => across(from.box, sys.box) > 0)
        .flatMap((from) => from.staves.map((was) => ({ staff, from, was, d: Math.abs(mid(was) - mid(staff)) })))
        .sort((a, b) => a.d - b.d || across(b.from.box, sys.box) - across(a.from.box, sys.box))[0];
      return near && near.d <= Math.max(near.was.y1 - near.was.y0, staff.y1 - staff.y0) * 0.6 ? [near]
        : line?.staves.length === sys.staves.length ? [{ staff, from: line, was: line.staves[i] }] : [];
    });
  });
  // The lower voice of a staff two share stays the lower, here and where they
  // sang together before.
  const lowerOn = new Set();
  for (const s of old.systems) for (const st of s.staves) if (st.lines.length > 1 && voicesOn(st, old).indexOf(Number(manual[s.index])) === 1) lowerOn.add(st.key);
  const to = (pair, lower) => voicesOn(pair.staff, now)[lower ? 1 : 0] ?? voicesOn(pair.staff, now)[0];
  const isLower = (pair, id) => (pair.was.lines.length > 1 ? voicesOn(pair.was, old).indexOf(id) === 1 : null);
  if (entry.manual) {
    const next = {};
    const markedStaff = {};
    now.systems.forEach((sys, i) => {
      const pair = pairs[i].find(({ from, was }) => {
        const id = manual[from.index];
        if (id == null || !was.lines.includes(Number(id))) return false;
        const key = entry.markedStaff?.[from.index];
        return key == null || key === was.key || !from.staves.some((st) => st.key === key && st.lines.includes(Number(id)));
      });
      if (!pair) return;
      next[sys.index] = to(pair, isLower(pair, Number(manual[pair.from.index])) ?? lowerOn.has(pair.was.key));
      markedStaff[sys.index] = pair.staff.key;
    });
    entry.manual = next;
    entry.markedStaff = markedStaff;
  }
  if (entry.mine != null) {
    const votes = new Map();
    for (const pair of pairs.flat()) {
      if (!pair.was.lines.includes(entry.mine)) continue;
      const id = to(pair, isLower(pair, entry.mine) ?? old.lines[entry.mine]?.voice === "lower");
      votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best != null) entry.mine = best;
  }
  const repeats = Object.keys(entry.repeats ?? {}).length;
  if (repeats) {
    const bars = (score, p) => score.measures.filter((m) => m.sheet === p);
    const bar = (n) => {
      const a = old.measures[n - 1];
      const at = a ? pages.findIndex((p) => p.was === a.sheet) : -1;
      if (at < 0) return null;
      const news = bars(now, at);
      const olds = bars(old, a.sheet);
      if (pages[at].retaken || pages[at].blob !== pages[at].first || !a.area) return news.length === olds.length ? news[olds.indexOf(a)].number : null;
      const best = news.filter((b) => b.area && Math.min(a.area.y1, b.area.y1) - Math.max(a.area.y0, b.area.y0) > (a.area.y1 - a.area.y0) / 2)
        .sort((b, c) => across(c.area, a.area) - across(b.area, a.area))[0];
      return best && across(best.area, a.area) > 0 ? best.number : null;
    };
    entry.repeats = Object.fromEntries(Object.entries(entry.repeats).map(([k, v]) => [bar(Number(k)), bar(Number(v))]).filter(([k, v]) => k != null && v != null));
  }
  return {
    unmarked: wasMarked && entry.manual ? now.systems.filter((s) => s.staves.length && !(s.index in entry.manual)).length : 0,
    repeats: repeats - Object.keys(entry.repeats ?? {}).length,
  };
}
const lostChoices = ({ unmarked, repeats }, title) => [
  unmarked && `Your part isn't marked in ${plural(unmarked, "line")} of the new reading. Tap Edit marks to mark it.`,
  repeats && `${plural(repeats, "repeat")} you set couldn't be kept: check them under Bars.`,
].filter(Boolean).map((x, i) => (i ? x : `${title}: ${x}`)).join(" ");

// Index in `to` of the item (system or bar, with page and box) in the same
// place as each item of `from`: same page, most vertical overlap, then
// nearest left edge. Without boxes, the same index.
function placeMap(from, to) {
  const map = new Map();
  from.forEach((a, i) => {
    if (!a.box) return to[i] && map.set(i, i);
    let best = null;
    let bestScore = -Infinity;
    to.forEach((b, j) => {
      if (!b.box || b.page !== a.page) return;
      const overlap = Math.min(a.box.y1, b.box.y1) - Math.max(a.box.y0, b.box.y0);
      const score = overlap - Math.abs(a.box.x0 - b.box.x0) * 1e-3;
      if (overlap > 0 && score > bestScore) (best = j), (bestScore = score);
    });
    if (best != null) map.set(i, best);
  });
  return map;
}

// Photos are any size; pdf-pages.js draws every page 2480 across (a very tall
// one narrower), and a saved score doesn't say which its pages were.
async function isPdfPage(blob) {
  const bmp = await createImageBitmap(blob).catch(() => null);
  const width = bmp?.width;
  bmp?.close();
  return width === 2480;
}

// The version whose reader is the first to read much better than those before
// (homr 1.0's model). Raise it when a reader does so again. On 227 pages of the
// test scores, those pageDoubt finds in the old reading went from 52 to 71 in
// 100 notes right when read again; those whose staves agree stayed at 82.
const BETTER_READER = 567;
// (Scores from before this was saved have none. A test build's "639_test" is 639.)
const byOldReader = (readBy) => !readBy || parseInt(String(readBy.version).replace(/^v/, ""), 10) < BETTER_READER;

// The doubtful pages of a score an older reader read: worked out once, kept
// with the score, and let go by Not now. null: nothing to offer.
function oldDoubts() {
  if (!byOldReader(current.readBy) || current.locked || current.sample || current.doubts || !current.images?.length) return null;
  if (!current.oldDoubts) {
    current.oldDoubts = current.pages.flatMap((x, i) => (x && !COPYIST_XML.test(x) && pageDoubt(x) >= DOUBTFUL ? [i] : []));
    updateEntry(current.id, { oldDoubts: current.oldDoubts }, true);
    if (current.oldDoubts.length) track("read-again-offered");
  }
  return current.oldDoubts.length ? current.oldDoubts : null;
}

// Pages that may have been misread (readScan: doubts), said under the title and
// on the Part sheet that covers it, until answered. A new photo takes the
// page's place, and only that page is read (not while the score is locked).
function showDoubts() {
  const old = oldDoubts();
  const pages = (old ?? current.doubts ?? []).filter((i) => current.images?.[i]);
  const one = pages.length === 1;
  const retake = current.locked ? [] : pages.filter((i) => !current.doubtsInPdf?.includes(i));
  for (const id of ["doubt-note", "doubt-note-pane"]) {
    const el = $(id);
    el.hidden = !pages.length;
    if (!pages.length) continue;
    const which = pages.map((i) => i + 1);
    const listed = one ? `Page ${which[0]}` : `Pages ${which.slice(0, -1).join(", ")} and ${which.at(-1)}`;
    const button = (textContent, onclick) => Object.assign(document.createElement("button"), { className: "link", textContent, onclick });
    if (old) {
      el.replaceChildren(
        `Partsong reads music better than when this score was read. ${listed} may have wrong notes. `,
        button("Read again", () => (track("read-again-offered: yes"), $("read-again").click())),
        " \u00b7 ",
        button("Not now", () => {
          track("read-again-offered: not now");
          current.oldDoubts = [];
          updateEntry(current.id, { oldDoubts: [] }, true);
          showDoubts();
        }),
      );
      continue;
    }
    // (Every page gets a link: the links give the numbers.)
    const names = !one && retake.length === pages.length ? `${which.length} pages` : listed;
    el.replaceChildren(`${names} may have wrong notes: the lines of music on ${one ? "it" : "them"} don't match up. ${retake.length ? "A clearer photo may read better. " : ""}`);
    if (retake.length && !one) el.append("New photo of page ");
    for (const i of retake) {
      const label = Object.assign(document.createElement("label"), { className: "link", tabIndex: 0, textContent: one ? "Take a new photo" : i + 1 });
      label.setAttribute("role", "button");
      if (!one) label.setAttribute("aria-label", `New photo of page ${i + 1}`);
      const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
      input.setAttribute("capture", "environment");
      // (before the camera opens, not after)
      input.onclick = (e) => reading && (e.preventDefault(), toast("Another score is being read. Take the new photo when it's done."));
      input.onchange = () => input.files[0] && retakePage(i, input.files[0]);
      label.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.click());
      label.append(input);
      el.append(label, " \u00b7 ");
    }
    el.append(button("OK", () => {
      track("pages-doubtful: OK");
      current.doubts = [];
      db.update(current.id, { doubts: [] }).catch(() => {});
      showDoubts();
    }));
  }
}

async function retakePage(i, file) {
  const entry = current;
  for (const id of ["doubt-note", "doubt-note-pane"]) $(id).textContent = `Getting the new photo of page ${i + 1} ready\u2026`;
  let blob;
  try {
    blob = await flatPhoto(await uprightPhoto(new Blob([await file.arrayBuffer()], { type: file.type })));
    (await createImageBitmap(blob)).close();
  } catch {
    if (current === entry) showDoubts();
    return toast("That photo couldn't be opened");
  }
  if (current !== entry || reading) { // (another score was opened, or is being read, meanwhile)
    if (current === entry) showDoubts();
    return toast(`The new photo of page ${i + 1} wasn't used, as another score was opened`);
  }
  track("pages-doubtful: new photo");
  // As Fix systems reads some pages again: the score stays as it was until it's done.
  const { id, created, title, images, pages, pending: _pending, excluded: _excluded, doubts: _doubts, ...settings } = liveEntry(entry);
  prepared = preparedAudio = null;
  const swap = (all, one) => all.map((x, k) => (k === i ? one : x));
  loadScan(swap(images, blob), swap(pages, null), id, created, title);
  scan.settings = { ...settings, systemsChecked: false };
  if (settings.drawings) scan.settings.drawings = swap(settings.drawings, null);
  if (settings.fromPdf) scan.settings.fromPdf = swap(settings.fromPdf, false);
  forgetHints(scan, i, false);
  scan.rereading = true;
  scan.pages[i].retaken = true;
  readScan();
}

function openScore(entry, nav = "push") {
  const partChosen = entry.mine != null || Object.keys(entry.manual ?? {}).length > 0; // before defaults below
  current = entry;
  renderAppOffer("practice");
  score = buildScore(entry.pages.map(parsePage));
  migrateLayout(entry);
  player?.close();
  player = new Player(score);
  playTracked = false;
  // A score that came by a link can be reported, once it's been seen (nothing
  // is asked before it's added: what's in it isn't known yet): straight away,
  // by a line under the title until it's answered either way, and afterwards
  // from the Part tab. One tap: the report carries the link, which lets us
  // open the shared copy and remove it; as an email if it can't be sent from here.
  const showing = () => current?.id === entry.id; // (a send can take a while: another score may be open by then)
  const answered = (reported = false) => {
    if (showing()) {
      $("received-note").hidden = $("received-note-pane").hidden = true;
      $("report-shared").hidden = reported; // (not reported: the Part tab keeps a way to, from now on)
    }
    entry.reportOffered = true;
    if (reported) entry.reported = true;
    db.update(entry.id, { reportOffered: true, ...(reported ? { reported: true } : {}) }).catch(() => {});
  };
  const byEmail = () => Object.assign(document.createElement("a"), { href: `mailto:${REPORT_TO}?subject=${encodeURIComponent("Report a shared score")}&body=${encodeURIComponent(`I was sent this score through Partsong and want to report it:\n\n${entry.receivedLink}\n\nWhat's wrong with it: `)}` }).click();
  const reportShared = async (button, words) => {
    const said = "Reported as a shared score that isn't music, or is offensive.";
    button.disabled = true;
    track("report-shared");
    const sent = await sendReport({ visit: VISIT, version: SHOWN_VERSION, device: deviceKind, said, link: entry.receivedLink, contact: "", details: `Partsong ${SHOWN_VERSION} · a score received by link` });
    button.disabled = false;
    if (sent) {
      answered(true);
      return toast("Reported. Thank you: we'll look at it.");
    }
    // It couldn't be sent from here: said, and the same report as an email on
    // the next tap (a mailto: opens only straight after a tap). The line stays.
    if (!showing()) return;
    button.textContent = "Couldn't send it: tap to report by email";
    button.onclick = () => {
      byEmail();
      button.textContent = words;
      button.onclick = () => reportShared(button, words);
    };
  };
  // (The line is in two places, under the title and at the top of the Part
  // sheet, which covers the first while it's open; once answered, the Part
  // tab's smaller line takes over unless it was reported.)
  $("received-note").hidden = $("received-note-pane").hidden = !entry.receivedLink || !!entry.reportOffered;
  $("report-shared").hidden = !entry.receivedLink || !entry.reportOffered || !!entry.reported;
  for (const [id, words] of [["report-shared-link", "report this shared score"], ["received-report", "Report it"], ["received-report-pane", "Report it"]]) {
    $(id).textContent = words;
    $(id).disabled = false;
    $(id).onclick = () => reportShared($(id), words);
  }
  $("received-ok").onclick = $("received-ok-pane").onclick = () => answered();
  showDoubts();
  player.onPosition = (beat) => {
    // Called every frame: the text is written only when the bar changes.
    const text = `Bar ${barAt(beat).number}`;
    if ($("position").textContent !== text) $("position").textContent = text;
    follow(beat);
    followRead(beat);
  };
  player.onEnd = () => setPlaying(false);
  player.mix = (lineId, t) => {
    if (lineId === myLineAt(t)) return { gain: 1, shift: 12 * current.octave };
    // Marked scores play every line, except a piano part left switched off.
    if (current.excluded.includes(lineId) && (!hasMarks() || score.lines[lineId].accompaniment)) return { gain: 0 };
    return { gain: othersGain, shift: 0 };
  };

  $("title").value = entry.title;
  $("share-status").textContent = "";
  for (const [id, label] of [["share-audio", SHARE_AUDIO], ["share-score", SHARE_SCORE], ["export-pdf", EXPORT_PDF]]) {
    clearTimeout($(id).revert);
    $(id).textContent = label;
  }
  $("to-bar").value = score.measures.length;
  $("from-bar").value = 1;
  $("from-bar").max = $("to-bar").max = score.measures.length;
  $("tempo").value = entry.tempo ?? 80;
  $("others").value = entry.others ?? 25;
  current.mine = Math.min(entry.mine ?? sopranoLine(), score.lines.length - 1);
  current.excluded = entry.excluded ?? score.lines.filter((l) => l.accompaniment).map((l) => l.id);
  current.manual = entry.manual ?? {};
  current.markedStaff = entry.markedStaff ?? {};
  repairReferences();
  current.octave = entry.octave ?? 0;
  $("octave").value = String(current.octave);
  current.repeats = entry.repeats ?? {};
  current.playRepeats = entry.playRepeats ?? true;
  renderRepeats();
  showAllParts = false;
  renderLines();
  renderPartChoice();
  applyLock();
  applyMix();
  updateLabels();
  player.bpm = Number($("tempo").value);
  player.instrument = $("instrument").value;
  $("position").textContent = "Bar 1";
  setPlaying(false);
  resumeAt = null;
  $("osmd").replaceChildren();
  osmdFor = null;
  resetZoom();
  show("practice", nav);
  // New scans (no part chosen yet) and photo-less scores start with settings
  // open, until the score has been played once: after that it opens on the music.
  $("panel").hidden = $("panel-backdrop").hidden = true;
  // (A score someone sent opens with it too, the sender's part not being theirs; the sheet
  // leaves some music in view.)
  setPanel(!entry.played && (!partChosen || !entry.images?.length || !!entry.received));
  renderFollow();
  // Pages (photos) when there are any to follow along on; otherwise the read score.
  $("view-toggle").hidden = $("follow").hidden;
  setView($("follow").hidden ? "read" : "pages");
  // Opened with the Part tab over part of the music: the first bar brought into view above
  // it, once its page is drawn (the top of the page is mostly margin and title).
  if (!$("panel").hidden && !$("follow").hidden) {
    const opened = entry;
    const firstBar = (tries = 0) => {
      if (current !== opened || $("panel").hidden || player?.playing) return;
      const view = pageViews[barAt(0).page];
      // (once the page is laid out: before, the bar's box has no size and seems in view)
      if (view?.w && followedBar && view.bar.getBoundingClientRect().height > 0) {
        keepInView(view.bar);
        if (tries >= 0) setTimeout(() => firstBar(-1), 600); // (again, once the pages above have settled)
      } else if (tries >= 0 && tries < 40) setTimeout(() => firstBar(tries + 1), 100);
    };
    setTimeout(firstBar, 100);
  }
}

// ---------- following along on the photos ----------

const SVG = "http://www.w3.org/2000/svg";
const MAX_SIDE = 4200; // must match normalise(): homr's coordinates are in that space
let pageViews = []; // per page: { svg, bar, playhead, note, w, h }
let followedBar = null;

function svgEl(tag, cls) {
  const el = document.createElementNS(SVG, tag);
  el.setAttribute("class", cls);
  el.style.display = "none";
  return el;
}

function renderFollow() {
  releasePhotos("practice");
  followedBar = null;
  pageViews = [];
  const images = current.images ?? [];
  $("follow").hidden = !images.length || !score.measures.some((m) => m.box);
  // An imported MusicXML file wasn't read: its notes are the editor's own.
  $("read-note").hidden = !images.length;
  $("photo-list").replaceChildren(
    ...images.flatMap((blob, p) => {
      const div = document.createElement("div");
      div.className = "page";
      const img = document.createElement("img");
      img.alt = `Page ${p + 1}`;
      img.src = photoUrl("practice", blob);
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("preserveAspectRatio", "none");
      const view = { svg, marks: document.createElementNS(SVG, "g"), fix: document.createElementNS(SVG, "g"), bar: svgEl("rect", "bar"), playhead: svgEl("line", "playhead"), note: svgEl("circle", "note") };
      svg.append(view.marks, view.fix, view.bar, view.playhead, view.note);
      img.onload = () => {
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        view.w = img.naturalWidth * scale;
        view.h = img.naturalHeight * scale;
        svg.setAttribute("viewBox", `0 0 ${view.w} ${view.h}`);
        if (p === 0) showBar(barRange()[0]);
        renderMarks();
        renderFix();
      };
      svg.onclick = (e) => (fixing ? fixTap(p, e) : marking ? toggleMark(p, e) : pickBar(p, e));
      pageViews.push(view);
      // Shown while checking systems: the page's number, under a red bar like
      // a system split (a new page always starts a new system).
      const label = document.createElement("p");
      label.className = "page-label";
      label.textContent = `Page ${p + 1}`;
      div.append(img, svg);
      return [label, div];
    }),
  );
}

function padded(box, view) {
  const px = box.barlines ? 0 : view.w * 0.015;
  const py = view.h * 0.025;
  return { x: box.x0 - px, y: box.y0 - py, w: box.x1 - box.x0 + 2 * px, h: box.y1 - box.y0 + 2 * py };
}

function showEl(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.style.display = "";
}
const hide = (el) => (el.style.display = "none");

// Highlights the bar at `beat`; while playing also moves the playhead and
// marks the note your part is singing.
function follow(beat, playing = true) {
  const bar = barAt(beat);
  if (!bar.area) return;
  const view = pageViews[bar.page];
  if (!view?.w) return;
  if (bar !== followedBar) {
    for (const v of pageViews) [v.bar, v.playhead, v.note].forEach(hide);
    const r = padded(bar.area, view);
    showEl(view.bar, { x: r.x, y: r.y, width: r.w, height: r.h, rx: view.w * 0.006 });
    followedBar = bar;
    scrollDue = playing ? beat : null;
  }
  if (!playing) return;

  const r = padded(bar.area, view);
  const onsets = bar.onsets;
  const i = onsets.findLastIndex((o) => o.t <= beat + 1e-6);
  const from = i >= 0 ? onsets[i] : { t: bar.start, x: r.x };
  const to = onsets[i + 1] ?? { t: bar.start + bar.length, x: r.x + r.w };
  const x = from.x + ((to.x - from.x) * (beat - from.t)) / Math.max(1e-6, to.t - from.t);
  showEl(view.playhead, { x1: x, x2: x, y1: r.y, y2: r.y + r.h });
  keepAcross(view.playhead);

  const mine = myLineAt(beat);
  const note = mine != null && score.lines[mine]?.notes.find((n) => n.t <= beat + 1e-6 && beat < n.t + n.dur);
  // (A note held over from the bar before may be on the system before.)
  const ownNote = note?.pos && note.pos.page === bar.page && note.t >= bar.start - 1e-6;
  if (note?.pos && note.pos.page === bar.page) {
    // Across the bar, the onset's average position is steadier than one note's.
    const cx = onsets.find((o) => Math.abs(o.t - note.t) < 1e-6)?.x ?? note.pos.x;
    showEl(view.note, { cx, cy: note.pos.y, r: view.w * 0.011 });
  } else hide(view.note);
  // Once a bar. In a bar too tall to show whole, it waits for the singer's own
  // note (their part may rest at first), until halfway through the bar.
  if (scrollDue != null && keepInView(view.bar, ownNote ? view.note : null, beat - scrollDue < bar.length / 2)) scrollDue = null;
}
let scrollDue = null; // the beat the bar was reached at, until it's been scrolled to

function showBar(beat) {
  followedBar = null;
  follow(beat, false);
  readBar = null;
  followRead(beat, false);
}

// Scrolls the playing bar into view. A bar taller than the space (a big system
// on a phone held sideways, in landscape view) can't all show: then it keeps the
// singer's own note (`mine`, when shown) in view, a little above the middle so
// the words under it show too.
// Returns false (nothing done) when `wait`ing for the note in a tall bar.
function keepInView(el, mine, wait = false) {
  const r = el.getBoundingClientRect();
  const top = document.querySelector("header").offsetHeight;
  const bar = document.querySelector(".transport").getBoundingClientRect(); // (down the side in landscape view)
  const sheet = $("panel").getBoundingClientRect();
  const under = !$("panel").hidden && sheet.width > window.innerWidth * 0.7; // (a sheet beside the music, sideways, isn't over it)
  const bottom = under ? sheet.top : bar.width < window.innerWidth / 2 ? window.innerHeight : bar.top;
  const space = bottom - top;
  if (r.height > space && mine && mine.style.display !== "none") {
    const m = mine.getBoundingClientRect();
    const y = (m.top + m.bottom) / 2;
    if (y < top + space * 0.2 || y > bottom - space * 0.4) window.scrollBy({ top: y - (top + space * 0.4), behavior: SMOOTH });
    return true;
  }
  if (r.height > space && wait) return false;
  if (r.top >= top && r.bottom <= bottom) return true;
  window.scrollBy({ top: r.top - top - Math.max(0, (bottom - top - r.height) / 3), behavior: SMOOTH });
  return true;
}

// Zoomed in, the music is wider than the screen: keep the playhead in view
// across as well, moving on when it nears the right (or jumps back to the
// start of the next system). It's called every frame: a smooth scroll that
// is started again each frame never gets going, so one already heading for
// the same place is left to finish.
function keepAcross(el) {
  const f = $("follow");
  if (f.scrollWidth <= f.clientWidth + 1) return;
  const x = el.getBoundingClientRect().left - f.getBoundingClientRect().left;
  if (x >= f.clientWidth * 0.1 && x <= f.clientWidth * 0.75) return;
  const left = Math.max(0, Math.min(f.scrollWidth - f.clientWidth, f.scrollLeft + x - f.clientWidth * 0.25));
  const to = f.acrossTo; // (on the element: resetZoom, which show() runs as the app starts, clears it)
  if (to != null && Math.abs(left - to) < f.clientWidth * 0.2 && Math.abs(f.scrollLeft - to) > 1) return;
  f.acrossTo = left;
  f.scrollTo({ left, behavior: SMOOTH });
}

// Zooming the music: pinching the pages zooms them alone (1–4 times), so the
// controls stay the same size; the point between the fingers stays put. On a
// computer, a trackpad pinch (or Ctrl + wheel) over the music does the same.
// Leaving the score sets it back.
function setZoom(z, mx, my) {
  const f = $("follow"), list = $("photo-list");
  const was = Number(list.dataset.zoom || 1);
  z = Math.min(4, Math.max(1, z));
  if (Math.abs(z - was) < 0.001) return;
  const fr = f.getBoundingClientRect(), lr = list.getBoundingClientRect();
  const k = z / was;
  list.dataset.zoom = z;
  list.style.width = z === 1 ? "" : `${z * 100}%`;
  f.scrollLeft = (mx - lr.left) * k - (mx - fr.left);
  window.scrollBy(0, (my - lr.top) * k - (my - lr.top));
}
function resetZoom() {
  delete $("photo-list").dataset.zoom;
  $("photo-list").style.width = "";
  $("follow").scrollLeft = 0;
  $("follow").acrossTo = null;
}
{
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const f = $("follow");
  f.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) pinch = { d: dist(e.touches) || 1, z: Number($("photo-list").dataset.zoom || 1) };
  }, { passive: true });
  f.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const [a, b] = e.touches;
    setZoom((pinch.z * dist(e.touches)) / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  }, { passive: false });
  const end = (e) => { if (e.touches.length < 2) pinch = null; };
  f.addEventListener("touchend", end);
  f.addEventListener("touchcancel", end);
  f.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(Number($("photo-list").dataset.zoom || 1) * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
  }, { passive: false });
}

// Tap position in the photo's coordinates.
function tapPoint(page, e) {
  const view = pageViews[page];
  const rect = view.svg.getBoundingClientRect();
  return { view, x: ((e.clientX - rect.left) / rect.width) * view.w, y: ((e.clientY - rect.top) / rect.height) * view.h };
}

// Tap a bar on a photo to start from it.
function pickBar(page, e) {
  const { view, x, y } = tapPoint(page, e);
  let best = null;
  let bestDist = Infinity;
  for (const bar of score.measures) {
    if (bar.page !== page || !bar.area) continue;
    const r = bar.area; // not padded: the padding reaches into the next system
    const dx = Math.max(r.x0 - x, 0, x - r.x1);
    const dy = Math.max(r.y0 - y, 0, y - r.y1);
    const d = dx * dx + dy * dy;
    if (d < bestDist) [best, bestDist] = [bar, d];
  }
  if (!best) return;
  $("from-bar").value = best.number;
  if (Number($("to-bar").value) < best.number) $("to-bar").value = score.measures.length;
  $("from-bar").onchange();
}

// ---------- your part: auto (one line) or manual (marked per system) ----------

let othersGain = 0.25;

// Marks (staff per system, set in mark-up mode) take precedence over the
// list choice whenever there are any, so nothing is lost by a stray tap.
const hasMarks = () => Object.keys(current.manual).length > 0;

// Scores saved by an older version can refer to lines or systems that no
// longer exist once the music is re-analysed; drop those references.
function repairReferences() {
  const okLine = (id) => Number.isInteger(Number(id)) && Number(id) >= 0 && Number(id) < score.lines.length;
  const manual = Object.fromEntries(
    Object.entries(current.manual).filter(([sys, id]) => okLine(id) && Number(sys) < score.systems.length),
  );
  const excluded = current.excluded.filter(okLine);
  const changed = Object.keys(manual).length !== Object.keys(current.manual).length || excluded.length !== current.excluded.length;
  if (!okLine(current.mine)) {
    current.mine = sopranoLine();
  }
  current.manual = manual;
  current.excluded = excluded;
  if (changed) updateEntry(current.id, { manual, excluded, mine: current.mine }, true);
}

function myLineAt(beat) {
  if (!hasMarks()) return current.mine;
  return current.manual[barAt(beat).system] ?? null;
}

// The list of parts is clearly wrong when a part's name comes up twice, or
// there are more sung lines than any choir score has (layouts that change
// between pages, e.g. Christ Is King: 16 lines, two of each SATB name). Then
// the panel shows how to get your part (Fix systems, then mark) instead.
// Numbered parts (score.js numberParts) are only doubtful when they vary from
// system to system.
let showAllParts = false;
function partsDoubtful() {
  if (score.partsVary) return true;
  if (score.numbered) return false;
  const names = score.lines.filter((l) => !l.accompaniment).map((l) => l.label);
  return new Set(names).size < names.length || names.length > 8;
}

// The part to start on: the soprano, named or hinted, else the first.
function sopranoLine() {
  return Math.max(0, score.lines.findIndex((l) => l.label === "Soprano" || l.hint === "Soprano"));
}

function renderPartChoice() {
  const marked = Object.keys(current.manual).length;
  updateChips();
  const doubt = partsDoubtful() && !showAllParts;
  // Systems you checked before reading aren't sent back to be checked again.
  const canFix = !!current.images?.length && (!current.systemsChecked || current.systemsChecked === "skipped");
  $("parts-doubt").hidden = !doubt;
  $("parts-list").hidden = doubt;
  $("parts-show").hidden = !doubt;
  $("show-parts").textContent = `Show the ${score.lines.length} parts it found`;
  $("doubt-fix-step").hidden = !canFix;
  $("doubt-intro").textContent = canFix
    ? "Its layout changes from page to page. Two steps get you your part exactly:"
    : current.images?.length
      ? "Its layout changes from page to page. Mark the staff you sing on the music:"
      : "Mark the staff you sing on the music instead:";
  $("doubt-mark-title").textContent = canFix ? "2. Mark your part" : "Mark your part";
  $("fix-link").hidden = !current.images?.length || (doubt && marked === 0 && canFix);
  $("auto-part").hidden = marked > 0;
  $("marked-part").hidden = marked === 0;
  $("marked-count").textContent = `${marked} of ${score.systems.length} systems`;
  // While marking: how far it has got, and what an unmarked line means.
  const left = score.systems.length - marked;
  const all = carried?.manual === current.manual && score.systems.length > 1;
  $("markup-count").replaceChildren(
    Object.assign(document.createElement("strong"), { textContent: all ? `All ${score.systems.length} lines marked.` : `${marked} of ${plural(score.systems.length, "line")} marked.` }),
    all && carried.shared ? ` Where two voices share your staff: the ${carried.step ? "lower" : "upper"}.` : left && marked ? " In a line you haven't marked, your part isn't picked out." : "",
  );
  $("markup-next").hidden = left === 0;
  $("tap-hint").textContent = fixing ? "Green lines are where Partsong thinks one line of music (system) ends and the next begins. Tap between two staves to add or remove a line." : marking ? "Tap the staff you sing." : "Tap a bar to start from there.";
}

// The sound is a preference for this device, not part of a score.
const INSTRUMENT_KEY = "partsong-instrument";
try {
  const saved = localStorage.getItem(INSTRUMENT_KEY);
  if ([...$("instrument").options].some((o) => o.value === saved)) $("instrument").value = saved;
} catch {}
$("instrument").onchange = () => {
  if (player) player.instrument = $("instrument").value;
  try {
    localStorage.setItem(INSTRUMENT_KEY, $("instrument").value);
  } catch {}
};

$("octave").onchange = () => {
  current.octave = Number($("octave").value);
  updateEntry(current.id, { octave: current.octave });
};

// markedStaff: which staff each mark was made on (system -> staff key), for
// shading it: one line can run over two staves of a system when the reader
// files them under one part.
function setMarks(manual, markedStaff = {}) {
  current.manual = manual;
  current.markedStaff = markedStaff;
  updateEntry(current.id, { manual, markedStaff });
  renderPartChoice();
  renderMarks();
}

$("clear-marks").onclick = () => {
  const b = $("clear-marks");
  if (b.dataset.confirm !== "1") {
    b.dataset.confirm = "1";
    b.textContent = "Tap again to clear";
    setTimeout(() => {
      b.dataset.confirm = "";
      b.textContent = "Clear marks";
    }, 3000);
    return;
  }
  b.dataset.confirm = "";
  b.textContent = "Clear marks";
  setMarks({});
};

// ---------- mark-up mode ----------

let marking = false;
let fixing = false; // marking systems (Fix systems) rather than your part

function startMarkup(mode = "part") {
  if ($("view-toggle").hidden) return;
  setView("pages");
  player.stop();
  // Reuse the open panel's history entry (going back then pushing would race).
  const fromPanel = history.state?.panel;
  setPanel(false, false);
  marking = true;
  fixing = mode === "systems";
  document.body.classList.add("marking");
  document.body.classList.toggle("fixing", fixing);
  $(fixing ? "fix-bar" : "markup-bar").hidden = false;
  if (fixing) startFix();
  const state = { screen: "practice", markup: true };
  if (fromPanel) history.replaceState(state, "");
  else history.pushState(state, "");
  renderPartChoice();
  renderMarks();
  window.scrollTo({ top: $("follow").offsetTop - 60, behavior: SMOOTH });
}
$("start-markup").onclick = () => startMarkup();
$("doubt-mark").onclick = () => startMarkup();
$("doubt-fix").onclick = () => startMarkup("systems");
$("show-parts").onclick = () => {
  showAllParts = true;
  renderPartChoice();
};
$("edit-markup").onclick = () => startMarkup();

// nav=false when the back button already left the mark-up history entry.
function endMarkup(nav = true) {
  if (!marking) return;
  marking = false;
  fixing = false;
  document.body.classList.remove("marking", "fixing");
  $("markup-bar").hidden = $("fix-bar").hidden = true;
  renderFix();
  if (nav && history.state?.markup) history.back();
  renderPartChoice();
  renderMarks();
}
$("markup-done").onclick = () => endMarkup();
// The first line of music not yet marked (its place on its page's picture).
function nextUnmarked() {
  const sys = score.systems.find((s) => !(s.index in current.manual) && s.staves?.length && pageViews[s.page]?.w);
  if (!sys) return null;
  return { sys, view: pageViews[sys.page], y0: Math.min(...sys.staves.map((st) => st.y0)), y1: Math.max(...sys.staves.map((st) => st.y1)) };
}
$("markup-next").onclick = () => {
  const next = nextUnmarked();
  if (!next) return;
  const r = next.view.marks.getBoundingClientRect();
  window.scrollTo({ top: window.scrollY + r.top + (next.y0 / next.view.h) * r.height - document.querySelector("header").offsetHeight - 24, behavior: SMOOTH });
};

// ---------- Check and fix systems: where one system ends and the next begins ----------
// For pages the reader grouped wrongly (parts then play out of step). Each
// page shows its staves' gaps: a green line where Partsong ends a system, a
// dotted one inside a system; a tap switches the nearest gap. Changed pages
// are read again with those systems, kept with the score (systemHints: page
// -> [top, bottom] ranges in photo coordinates, one per system).

let fixDraft = {}; // page -> { rows: [{ y0, y1 }], splits: [bool per gap], initial }

// A page's staves top to bottom, one per row (a row the reader split across
// two systems side by side counts once), and whether the reader starts a new
// system at each gap between them.
function pageRows(page, systems = score.systems.filter((sys) => sys.page === page)) {
  const staves = systems
    .flatMap((sys) => sys.staves.filter((st) => Number.isFinite(st.y0) && Number.isFinite(st.y1)).map((st) => ({ y0: st.y0, y1: st.y1, sys: sys.index })))
    .sort((a, b) => a.y0 - b.y0);
  const rows = [];
  for (const st of staves) {
    const last = rows.at(-1);
    const mid = (st.y0 + st.y1) / 2;
    if (last && mid < last.y1) {
      last.y1 = Math.max(last.y1, st.y1);
      last.systems.add(st.sys);
    } else rows.push({ y0: st.y0, y1: st.y1, systems: new Set([st.sys]) });
  }
  const splits = rows.slice(1).map((row, i) => ![...row.systems].some((s) => rows[i].systems.has(s)));
  return { rows: rows.map(({ y0, y1 }) => ({ y0, y1 })), splits, initial: splits.slice() };
}

function startFix() {
  fixDraft = {};
  for (let p = 0; p < pageViews.length; p++) fixDraft[p] = pageRows(p);
  renderFix();
}

function fixTap(page, e) {
  const { y } = tapPoint(page, e);
  if (toggleGap(fixDraft[page], y)) renderFix();
}

// Switches the gap between staves nearest y (a split or not).
function toggleGap(d, y) {
  if (!d?.splits.length) return false;
  const gap = (i) => (d.rows[i].y1 + d.rows[i + 1].y0) / 2;
  let nearest = 0;
  for (let i = 1; i < d.splits.length; i++) if (Math.abs(gap(i) - y) < Math.abs(gap(nearest) - y)) nearest = i;
  d.splits[nearest] = !d.splits[nearest];
  return true;
}

// A page's gaps as lines on its overlay: green where a system ends, dotted
// inside one; and down the left margin a bracket for each system, so that the
// staves it holds are seen at a glance.
function drawGaps(g, d, w) {
  g.replaceChildren();
  let first = 0;
  d.rows.forEach((row, i) => {
    if (i < d.splits.length && !d.splits[i]) return;
    const bracket = document.createElementNS(SVG, "line");
    for (const [k, v] of Object.entries({ class: "fix-bracket", "stroke-width": w * 0.011, x1: w * 0.02, x2: w * 0.02, y1: d.rows[first].y0, y2: row.y1 })) bracket.setAttribute(k, v);
    g.append(bracket);
    first = i + 1;
  });
  d.splits.forEach((split, i) => {
    const y = (d.rows[i].y1 + d.rows[i + 1].y0) / 2;
    const line = document.createElementNS(SVG, "line");
    for (const [k, v] of Object.entries({ class: split ? "fix-split" : "fix-gap", x1: w * 0.02, x2: w * 0.98, y1: y, y2: y })) line.setAttribute(k, v);
    g.append(line);
  });
}

// The systems a page's splits make, as y ranges reaching halfway to the
// neighbouring staves (the reader puts a staff in the range its middle is in).
function fixBands(d, h) {
  const bands = [];
  let start = 0;
  for (let i = 0; i < d.rows.length; i++) {
    if (i < d.splits.length && !d.splits[i]) continue;
    const top = start > 0 ? (d.rows[start - 1].y1 + d.rows[start].y0) / 2 : d.rows[start].y0 - h * 0.015;
    const bottom = i + 1 < d.rows.length ? (d.rows[i].y1 + d.rows[i + 1].y0) / 2 : d.rows[i].y1 + h * 0.015;
    bands.push([top, bottom]);
    start = i + 1;
  }
  return bands;
}

function renderFix() {
  for (const [p, view] of pageViews.entries()) {
    view.fix.replaceChildren();
    const d = fixDraft[p];
    if (fixing && view.w && d) drawGaps(view.fix, d, view.w);
  }
  $("fix-systems").textContent = systemsCount(fixDraft);
  // As read: changes only when the pages are read again.
  $("fix-bars").textContent = `${score.measures.length} bar${score.measures.length === 1 ? "" : "s"} read.`;
}

// How many systems the green lines make on all the pages, to compare with the
// printed music (a row read as two systems side by side counts once): "so
// far" while pages are still being found.
function systemsCount(drafts, finished = true) {
  const n = Object.values(drafts).reduce((sum, d) => sum + (d.rows.length ? d.splits.filter(Boolean).length + 1 : 0), 0);
  // ("so far" beside "Finding systems: page 2 of 6…", which says what they are.)
  return finished ? `${n} line${n === 1 ? "" : "s"} of music in all.` : `${n} so far.`;
}

$("start-fix").onclick = () => startMarkup("systems");
$("fix-cancel").onclick = () => endMarkup();
$("fix-done").onclick = () => {
  // Pages whose splits were changed; the others keep how they were read.
  const changed = Object.entries(fixDraft)
    .filter(([, d]) => d.splits.some((x, i) => x !== d.initial[i]))
    .map(([p]) => Number(p));
  if (!changed.length || reading) return endMarkup();
  const hints = { ...(current.systemHints ?? {}) };
  for (const p of changed) hints[p] = fixBands(fixDraft[p], pageViews[p].h);
  // Stay on this history entry (going back here would land after the reading
  // screen opens and close it).
  history.replaceState({ screen: "practice" }, "");
  endMarkup(false);
  // Read just those pages again, as Read again does (the score stays as it
  // was until the reading is done).
  const { id, created, title, images, pages: xmls, pending: _pending, excluded: _excluded, ...settings } = liveEntry(current);
  prepared = preparedAudio = null;
  loadScan(images, xmls.map((x, i) => (changed.includes(i) ? null : x)), id, created, title);
  scan.settings = { ...settings, systemHints: hints, systemsChecked: true };
  scan.rereading = true;
  readScan();
};

// A staff's lines, upper voice first. Parts numbered by voice (a score whose
// staves change) have no upper/lower of their own: the lower-numbered part is
// the upper voice.
const VOICE_ORDER = { upper: 0, only: 1, lower: 2 };
const voicesOn = (staff, of = score) => staff.lines.slice().sort((a, b) => VOICE_ORDER[of.lines[a].voice] - VOICE_ORDER[of.lines[b].voice] || a - b);

// The marks one tap made on every line of music: { manual, sys and key (where),
// step (0: upper voice, 1: lower), shared (a staff of two voices among them),
// untouched (systems not tapped since) }.
let carried = null;

// Whether a staff is the same singers' in every line of music: each has the same
// staves, and each staff starts it in the same clef (Angelus: three staves for
// tenors and basses, then three for sopranos and altos). A treble clef with a
// little 8 counts as one without, as the reader can miss the 8. A piano's clefs
// come and go, so the parts on two staves don't count where others are on one.
function sameStaffThroughout() {
  const same = (all) => all.every((x) => x === all[0]);
  if (!same(score.systems.map((s) => s.staves.map((st) => st.key).join()))) return false;
  const pages = current.pages.map((x) => parsePage(x).parts);
  const single = pages.flat().some((p) => p.staves === 1);
  const parts = pages.map((all) => all.filter((p) => !single || p.staves === 1));
  return same(parts.map((all) => all.length)) &&
    (parts[0] ?? []).every((_, i) => same(parts.flatMap((all) => all[i].measures.filter((m, b) => !b || m.newSystem).map((m) => m.clefs))));
}

// Tap a staff to mark it as yours in that system. Tapping the marked staff
// again steps upper voice -> lower voice -> unmarked (one-voice staff: unmarks).
function toggleMark(page, e) {
  const { x, y } = tapPoint(page, e);
  const gap = (a0, a1, v) => Math.max(a0 - v, 0, v - a1);
  // The staff nearest the tap on this page, whichever system it's in (systems
  // can overlap on the photo when the reader misjudges them).
  const cands = score.systems
    .filter((s) => s.page === page && s.box)
    .flatMap((sys) => sys.staves.map((staff) => ({ sys, staff, dy: gap(staff.y0, staff.y1, y), dx: gap(sys.box.x0, sys.box.x1, x) })))
    .sort((a, b) => a.dy - b.dy || a.dx - b.dx);
  const best = cands[0];
  if (!best) return;
  const { sys, staff } = best;
  // The same staff can belong to two systems the reader split one row into:
  // mark (or unmark) it in each, starting over unless it's marked in all.
  const targets = [best, ...cands.filter((c) => c.sys !== sys && c.dy === 0 && best.dy === 0 && c.staff.key === staff.key)];
  // Where every line of music has the same staves, the first mark goes on that
  // staff in them all (a report, 22 Dec: one line of 19 marked, and no part
  // picked out in the rest). Tapped again before any other, it steps them all to
  // the lower voice, then unmarks them; a tap on another line changes only that one.
  const again = carried?.manual === current.manual && carried.sys === sys && carried.key === staff.key;
  const carry = again || (!hasMarks() && sameStaffThroughout());
  if (carry) for (const s of score.systems) if (!targets.some((c) => c.sys === s)) targets.push({ sys: s, staff: s.staves.find((st) => st.key === staff.key) });
  // (Taught to tap your staff in each line, a singer may tap one filled in
  // already: that first tap marks it, as if it hadn't been.)
  const untouched = carried?.untouched;
  const fresh = !again && targets.every((c) => untouched?.has(c.sys));
  const onStaff = (c) => c.staff.lines.includes(current.manual[c.sys.index]) && (current.markedStaff?.[c.sys.index] ?? c.staff.key) === c.staff.key;
  const everywhere = targets.every(onStaff);
  const voices = Math.max(...(carry ? targets : [best]).map((c) => c.staff.lines.length));
  const now = again ? carried.step : everywhere && !fresh ? voicesOn(staff).indexOf(current.manual[sys.index]) : -1;
  const next = now + 1 < voices ? now + 1 : null;
  const manual = { ...current.manual };
  const markedStaff = { ...current.markedStaff };
  for (const c of targets) {
    delete manual[c.sys.index];
    delete markedStaff[c.sys.index];
    if (next == null) continue;
    manual[c.sys.index] = voicesOn(c.staff)[next] ?? voicesOn(c.staff)[0];
    markedStaff[c.sys.index] = c.staff.key;
  }
  if (carry) carried = next == null ? null : { manual, sys, key: staff.key, step: next, shared: voices > 1, untouched: new Set(score.systems.filter((s) => s !== sys)) };
  else for (const c of targets) untouched?.delete(c.sys);
  setMarks(manual, markedStaff);
}

// Shades the staff you've marked in each system, or, with nothing marked, the
// staff of the part chosen from the list (Part 2, alto?); while marking, the next
// line still to mark is outlined.
function renderMarks() {
  const next = marking && !fixing && Object.keys(current.manual).length ? nextUnmarked() : null;
  for (const [p, view] of pageViews.entries()) {
    view.marks.replaceChildren();
    if (!view.w) continue;
    if (next?.sys.page === p) {
      const x0 = next.sys.box?.x0 ?? view.w * 0.04;
      const x1 = next.sys.box?.x1 ?? view.w * 0.96;
      const pad = view.h * 0.008;
      const outline = document.createElementNS(SVG, "rect");
      for (const [k, v] of Object.entries({ class: "unmarked-next", x: x0 - pad, y: next.y0 - pad, width: x1 - x0 + 2 * pad, height: next.y1 - next.y0 + 2 * pad, rx: view.w * 0.008 })) outline.setAttribute(k, v);
      view.marks.append(outline);
    }
    const marked = Object.keys(current.manual).length ? current.manual : marking ? {} : Object.fromEntries(score.systems.map((_, i) => [i, current.mine]));
    for (const [sysIndex, lineId] of Object.entries(marked)) {
      const sys = score.systems[sysIndex];
      const line = score.lines[lineId];
      const tapped = sys?.page === p && sys.staves.find((st) => st.key === current.markedStaff?.[sysIndex] && st.lines.includes(Number(lineId)));
      // (A chosen part is shaded only where a staff has it: not on a system without it.)
      const staff = tapped || (sys?.page === p && (sys.staves.find((st) => st.lines.includes(Number(lineId))) ?? (marked === current.manual ? sys.staves.find((st) => st.key === line?.staffKey) : null)));
      if (!staff) continue;
      const px = view.w * 0.015;
      const py = view.h * 0.012;
      // The staff's own outline when the reader gave one (the whole line), else
      // the span of its notes.
      const x0 = staff.x0 ?? sys.box.x0;
      const x1 = staff.x1 ?? sys.box.x1;
      const rect = document.createElementNS(SVG, "rect");
      rect.setAttribute("class", "mark");
      rect.setAttribute("x", x0 - px);
      rect.setAttribute("y", staff.y0 - py);
      rect.setAttribute("width", x1 - x0 + 2 * px);
      rect.setAttribute("height", staff.y1 - staff.y0 + 2 * py);
      rect.setAttribute("rx", view.w * 0.006);
      view.marks.append(rect);
      if (staff.lines.length > 1) {
        const label = document.createElementNS(SVG, "text");
        label.setAttribute("class", "mark-label");
        label.setAttribute("x", x1 + px - view.w * 0.005);
        label.setAttribute("y", staff.y0 - py - view.h * 0.004);
        label.setAttribute("text-anchor", "end");
        label.setAttribute("font-size", view.w * 0.03);
        label.textContent = voicesOn(staff)[0] === Number(lineId) ? "upper voice" : "lower voice";
        view.marks.append(label);
      }
    }
  }
}

function barAt(beat) {
  let lo = 0;
  let hi = score.measures.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (score.measures[mid].start <= beat + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return score.measures[lo];
}

// ---------- lock: stops accidental changes to the part, title and delete ----------

function applyLock() {
  const locked = !!current.locked;
  $("lock").checked = locked;
  $("panel").classList.toggle("locked", locked);
  $("title").readOnly = locked;
  $("title-icon").textContent = locked ? "🔒" : "✎";
  for (const el of [
    ...document.querySelectorAll("#lines input"),
    $("octave"),
    $("start-markup"),
    $("edit-markup"),
    $("clear-marks"),
    $("delete"),
    $("read-again"),
    $("start-fix"),
    $("doubt-mark"),
    $("doubt-fix"),
  ]) el.disabled = locked;
  renderPartChoice();
  showDoubts();
  $("read-again").hidden = !current.images?.length;
}

$("lock").onchange = () => {
  current.locked = $("lock").checked;
  updateEntry(current.id, { locked: current.locked });
  applyLock();
};

// Each repeat the reader found, with the bar it goes back to. A forward repeat
// at the start of a line is easy to miss, so the start can be corrected here.
function renderRepeats() {
  const ends = score.measures.filter((m) => m.repeatBackward);
  $("repeats").hidden = !ends.length;
  $("play-repeats").checked = current.playRepeats !== false;
  $("repeat-list").replaceChildren(
    ...ends.map((m) => {
      const li = document.createElement("li");
      li.innerHTML = `<span></span> goes back to bar <input type="number" min="1" inputmode="numeric">`;
      li.querySelector("span").textContent = `Repeat at bar ${m.number}`;
      const input = li.querySelector("input");
      input.max = m.number;
      input.value = current.repeats[m.number] ?? m.repeatTo + 1;
      input.disabled = current.playRepeats === false;
      input.onchange = () => {
        const bar = Math.min(m.number, Math.max(1, Math.round(Number(input.value)) || m.repeatTo + 1));
        input.value = bar;
        current.repeats = { ...current.repeats, [m.number]: bar };
        updateEntry(current.id, { repeats: current.repeats });
        restartIfPlaying();
      };
      return li;
    }),
  );
}
$("play-repeats").onchange = () => {
  current.playRepeats = $("play-repeats").checked;
  updateEntry(current.id, { playRepeats: current.playRepeats });
  renderRepeats();
  restartIfPlaying();
};

function restartIfPlaying() {
  resumeAt = null;
  if (player?.playing) startPlayback();
}

function renderLines() {
  updateChips();
  $("lines").replaceChildren(
    ...score.lines.map((line) => {
      const li = document.createElement("li");
      li.className = line.id === current.mine ? "mine" : "";
      const midis = line.notes.map((n) => n.midi);
      const range = `${noteName(Math.min(...midis))}–${noteName(Math.max(...midis))}`;
      li.innerHTML = `
        <label class="pick"><input type="radio" name="mine"><span></span><span class="range">${range}</span></label>
        <label class="include"><input type="checkbox"> play</label>`;
      li.querySelector(".pick span").textContent = line.label;
      // A guessed name, less sure than the number.
      if (line.hint) li.querySelector(".pick span").after(Object.assign(document.createElement("span"), { className: "hint-name", textContent: `${line.hint.toLowerCase()}?` }));
      const radio = li.querySelector('input[type="radio"]');
      radio.checked = line.id === current.mine;
      radio.onchange = () => {
        current.mine = line.id;
        updateEntry(current.id, { mine: line.id });
        renderLines();
        applyMix();
        renderMarks();
      };
      const include = li.querySelector('input[type="checkbox"]');
      include.checked = !current.excluded.includes(line.id);
      include.onchange = () => {
        current.excluded = include.checked
          ? current.excluded.filter((x) => x !== line.id)
          : [...current.excluded, line.id];
        updateEntry(current.id, { excluded: current.excluded });
        applyMix();
      };
      return li;
    }),
  );
  if (current.locked) for (const el of document.querySelectorAll("#lines input")) el.disabled = true;
}

// Takes effect from the next notes scheduled (within a quarter second).
function applyMix() {
  othersGain = Number($("others").value) / 100;
}

function updateLabels() {
  $("others-val").textContent = `${$("others").value}%`;
  $("tempo-val").textContent = $("tempo").value;
  updateChips();
}

$("others").oninput = () => {
  updateLabels();
  applyMix();
};
// (Guarded: Firefox has sent the sliders' events before any score was open.)
$("others").onchange = () => current && updateEntry(current.id, { others: Number($("others").value) });
$("tempo").oninput = () => {
  updateLabels();
  player?.setTempo(Number($("tempo").value));
};
$("tempo").onchange = () => current && updateEntry(current.id, { tempo: Number($("tempo").value) });
$("title").onchange = () => {
  current.title = $("title").value.trim() || current.title;
  $("title").value = current.title;
  updateEntry(current.id, { title: current.title });
};

function barNumbers() {
  const n = score.measures.length;
  const from = Math.min(Math.max(1, Number($("from-bar").value) || 1), n);
  const to = Math.min(Math.max(from, Number($("to-bar").value) || n), n);
  return [from, to];
}

function barRange() {
  const [from, to] = barNumbers();
  const last = score.measures[to - 1];
  return [score.measures[from - 1].start, last.start + last.length];
}

// What to play for the chosen bars: stretches of the score in order, taking
// repeats (unless switched off) with any corrected repeat starts.
function playSegments([from, to] = barNumbers()) {
  const targets = Object.fromEntries(Object.entries(current.repeats ?? {}).map(([bar, toBar]) => [bar - 1, toBar - 1]));
  const order = current.playRepeats === false
    ? Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i)
    : playOrder(score.measures, from - 1, to - 1, targets);
  const segments = [];
  for (const i of order) {
    const m = score.measures[i];
    const last = segments.at(-1);
    if (last && Math.abs(last.to - m.start) < 1e-6) last.to = m.start + m.length;
    else segments.push({ from: m.start, to: m.start + m.length });
  }
  return segments;
}

// After a pause: where playback stopped (in the score and along the play
// order), so play carries on from there, including on a repeat's second time.
let resumeAt = null; // { beat, offset, key }
const rangeKey = () => JSON.stringify([barNumbers(), current.repeats, current.playRepeats]);

function startPlayback(offset = 0) {
  // Treat the first bar as new, so it's scrolled into view.
  followedBar = null;
  readBar = null;
  player.play(playSegments(), offset, $("loop").checked);
}

// While playing, the screen stays on: a phone that dimmed and locked itself
// would hide the page, and that pauses (see "visibilitychange" by Play).
function setPlaying(on) {
  $("play").classList.toggle("playing", on);
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
  if (on && !setPlaying.lock) setPlaying.lock = navigator.wakeLock?.request("screen").catch(() => null);
  if (!on && setPlaying.lock) {
    setPlaying.lock.then((l) => l?.release().catch(() => {}));
    setPlaying.lock = null;
  }
}

// nav=false when responding to the back button (history already moved).
// The sheet shows one thing at a time (`pane`: part, with the score's own
// actions under it, tempo, mix, loop or share), each opened by its tab (down
// the side in landscape view).
let panelOpener = null;
function setPanel(open, nav = true, pane = "part") {
  const wasOpen = !$("panel").hidden;
  const focusInside = $("panel").contains(document.activeElement); // (before it hides, which takes the focus off it)
  if (open) {
    if (pane) $("panel").dataset.pane = pane;
    else delete $("panel").dataset.pane;
    for (const el of $("panel").querySelectorAll("[data-pane]")) el.classList.toggle("pane-off", !!pane && el.dataset.pane !== pane);
    $("panel").scrollTop = 0;
    // (a short sheet over the music being heard: the music isn't dimmed)
    $("panel-backdrop").classList.toggle("clear", ["tempo", "mix", "loop"].includes(pane));
  }
  $("panel").hidden = !open;
  $("panel-backdrop").hidden = !open;
  document.documentElement.classList.toggle("sheet-over", open && !$("panel-backdrop").classList.contains("clear"));
  document.documentElement.classList.toggle("sheet-open", open); // (room under the music to scroll it above the sheet)
  // For a keyboard or a screen reader: into the sheet as it opens, and back
  // to what opened it.
  if (open && !wasOpen) {
    panelOpener = document.activeElement;
    // (once it's in view: it can't take the focus while still hidden)
    setTimeout(() => !$("panel").hidden && !$("panel").contains(document.activeElement) && $("panel").focus({ preventScroll: true }), 60);
  } else if (!open && wasOpen) {
    if (focusInside && panelOpener?.isConnected) panelOpener.focus({ preventScroll: true });
    panelOpener = null;
  }
  const shown = open ? $("panel").dataset.pane ?? "" : null;
  $("settings").setAttribute("aria-expanded", String(open && shown === ""));
  for (const chip of document.querySelectorAll(".chip")) chip.setAttribute("aria-expanded", String(shown === chip.dataset.open));
  if (open && current) updateAudioButton();
  updateChips();
  if (!nav || open === wasOpen) return;
  if (open) history.pushState({ screen: "practice", panel: true, pane }, "");
  else if (history.state?.panel) history.back();
}
// A tap on what's open closes it; on another, changes to it.
const openPane = (pane) => setPanel($("panel").hidden || ($("panel").dataset.pane ?? "") !== pane, true, pane);
$("settings").onclick = () => openPane("part"); // (landscape only: the whole sheet)
for (const chip of document.querySelectorAll(".chip")) chip.onclick = () => openPane(chip.dataset.open);
// What each chip says: the part chosen, the tempo, and the bars set.
function updateChips() {
  if (!current || !score) return;
  const marked = Object.keys(current.manual ?? {}).length;
  const mine = score.lines.find((l) => l.id === current.mine);
  $("chip-part").textContent = marked ? "Your marks" : mine ? mine.label : "Your part";
  $("chip-tempo").textContent = `\u2669 ${$("tempo").value}`;
  const [from, to] = barNumbers();
  const whole = from === 1 && to === score.measures.length;
  $("chip-loop").textContent = $("loop").checked ? `Loop ${from}\u2013${to}` : whole ? "Bars" : `Bars ${from}\u2013${to}`;
  $("chip-loop").classList.toggle("set", $("loop").checked || !whole);
  $("whole-piece").parentElement.hidden = whole && !$("loop").checked;
}
$("whole-piece").onclick = () => {
  $("from-bar").value = 1;
  $("to-bar").value = score.measures.length;
  $("loop").checked = false;
  $("from-bar").onchange();
};
// A step slower or faster, as the slider does it.
for (const [id, by] of [["tempo-down", -2], ["tempo-up", 2]]) {
  $(id).onclick = () => {
    $("tempo").value = Number($("tempo").value) + by;
    $("tempo").oninput();
    $("tempo").onchange();
  };
}
// "?" buttons show and hide the explanation they point at.
for (const q of document.querySelectorAll(".q")) {
  q.onclick = () => {
    const help = $(q.getAttribute("aria-controls"));
    help.hidden = !help.hidden;
    q.setAttribute("aria-expanded", String(!help.hidden));
  };
}
// A change to anything that's heard means the audio needs preparing again.
// The link check reads the score from storage, so only once a change is made
// (a slider let go), not for every step of a drag.
$("panel").addEventListener("input", () => current && updateAudioButton(false));
$("panel").addEventListener("change", () => current && updateAudioButton());
// What gets used on the practice screen, each counted once per opening of a
// score: which sheets are opened, and whether the tempo, the mix, the bars or
// the part were changed (and the part how: marked, or from the list).
const usedHere = new Set();
function used(what) {
  const key = `${current?.id}:${what}`;
  if (usedHere.has(key)) return;
  usedHere.add(key);
  track(`practice: ${what}`);
}
for (const chip of document.querySelectorAll(".chip")) chip.addEventListener("click", () => !$("panel").hidden && used(`${chip.dataset.open} sheet`));
$("panel").addEventListener("change", (e) => {
  if (e.target.id === "tempo") used("tempo changed");
  else if (e.target.name === "mine") used("part from the list");
  else if (e.target.closest('[data-pane="mix"]')) used("mix changed");
  else if (e.target.closest('[data-pane="loop"]')) used("bars set");
});
for (const id of ["tempo-down", "tempo-up"]) $(id).addEventListener("click", () => used("tempo changed"));
$("markup-done").addEventListener("click", () => used("part marked"));
$("panel-close").onclick = () => setPanel(false);
$("panel-backdrop").onclick = () => setPanel(false);

// Swipe the panel's handle down to close it.
{
  let startY = null;
  let onHandle = false;
  const head = $("panel-head");
  head.addEventListener("pointerdown", (e) => {
    onHandle = !!e.target.closest("button");
    startY = e.clientY;
    try {
      head.setPointerCapture(e.pointerId);
    } catch {}
  });
  head.addEventListener("pointermove", (e) => {
    if (startY == null) return;
    $("panel").style.transform = `translateY(${Math.max(0, e.clientY - startY)}px)`;
  });
  const end = (e) => {
    if (startY == null) return;
    const dragged = e.clientY - startY;
    startY = null;
    $("panel").style.transform = "";
    // (a tap on the handle too: the head holds the pointer, so no click comes)
    if (dragged > 60 || (onHandle && e.type === "pointerup" && Math.abs(dragged) < 8)) setPanel(false);
  };
  head.addEventListener("pointerup", end);
  head.addEventListener("pointercancel", end);
}

// Switching to another app pauses (as the pause button does, so Play carries
// on from there). Locking the phone does the same: the page can't tell them apart.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && player?.playing) $("play").click();
});
$("play").onclick = () => {
  if (player.playing) {
    player.stop();
    resumeAt = { beat: player.position(), offset: player.offset(), key: rangeKey() };
    return;
  }
  const offset = resumeAt?.key === rangeKey() ? resumeAt.offset : 0;
  resumeAt = null;
  startPlayback(offset);
  setPlaying(true);
  if (!playTracked) track("play", hasMarks() ? "play (marked)" : "play");
  if (!current?.sample) try { localStorage.setItem(PLAYED, "1"); } catch {} // a score of the singer's own, or shared to them
  playTracked = true;
  if (!current.played) {
    current.played = true;
    db.update(current.id, { played: true }).catch(() => {});
  }
  if (current.received && !current.receivedPlayed) {
    current.receivedPlayed = true;
    db.update(current.id, { receivedPlayed: true }).catch(() => {});
    track(`play-received (${deviceKind})`);
    firstStep("shared score played");
  }
};

$("rewind").onclick = () => {
  resumeAt = null;
  const [from, to] = barRange();
  if (player.playing) startPlayback();
  else {
    showBar(from);
    $("position").textContent = `Bar ${barAt(from).number}`;
  }
};

for (const id of ["from-bar", "to-bar", "loop"]) {
  $(id).onchange = () => {
    resumeAt = null;
    const [from, to] = barRange();
    if (player.playing) startPlayback();
    else {
      showBar(from);
      $("position").textContent = `Bar ${barAt(from).number}`;
    }
    updateChips();
  };
}

// Read a score's photos again (e.g. after the reader improves), keeping its
// title and settings. It stays as it was until the new reading is saved.
$("read-again").onclick = () => {
  if (reading) return show("scan");
  // Parts switched off are saved by their place in the parts list, which a new
  // reading can change: go back to the default (the piano off).
  const { id, created, title, images, pages, pending: _pending, excluded: _excluded, ...settings } = liveEntry(current);
  prepared = preparedAudio = null;
  // A PDF copyist read (pdf-drawing.js) would read the same again, from its
  // drawing: its pages are kept, and the read is done at once.
  const byCopyist = pages.length && pages.every((x) => COPYIST_XML.test(x ?? ""));
  loadScan(images, byCopyist ? pages : [], id, created, title);
  // Read afresh: systems fixed before are let go ({}, so the saved score's are
  // replaced too), as they were fixed for what the reader found then (Of a
  // Rose, fixed in November: homr 1.0 lost a piano to them). The systems are
  // shown to check again.
  scan.settings = { ...settings, systemHints: {}, systemsChecked: false };
  scan.rereading = true;
  readScan();
};

$("delete").onclick = () => {
  // Being read again (Read again, then opened from the library): the read's save would bring it back.
  if (reading && current.id === scan.id) {
    $("delete").textContent = "Stop reading it first";
    setTimeout(() => ($("delete").textContent = "Delete"), 3000);
    return;
  }
  if ($("delete").dataset.confirm !== "1") {
    $("delete").dataset.confirm = "1";
    $("delete").textContent = "Tap again to delete";
    setTimeout(() => {
      $("delete").dataset.confirm = "";
      $("delete").textContent = "Delete";
    }, 3000);
    return;
  }
  $("delete").dataset.confirm = "";
  $("delete").textContent = "Delete";
  db.remove(current.id).finally(goHome);
};

// ---------- Pages / As read ----------

// Follow-along on the As read view: OSMD knows where it drew each bar.
let readViews = []; // per page: { osmd, div, bar, playhead }
let readBar = null;

function readMark(cls) {
  const el = document.createElement("div");
  el.className = cls;
  el.hidden = true;
  return el;
}

// Bar `i` of a rendered page, in pixels within its container.
function readBarBox(view, i) {
  const staves = view.osmd?.GraphicSheet?.MeasureList?.[i];
  if (!staves) return null;
  const unit = 10 * view.osmd.zoom; // OSMD units -> px (osmd is set: staves were found)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let lead = 0; // clef/key/time at the start of a system
  const at = new Map(); // where each note in the bar starts: beat -> x
  for (const m of staves) {
    const ps = m?.PositionAndShape;
    if (!ps) continue;
    lead = Math.max(lead, m.beginInstructionsWidth || 0);
    for (const e of m.staffEntries ?? []) {
      const beat = 4 * (e.relInMeasureTimestamp?.RealValue ?? NaN);
      const x = e.PositionAndShape?.AbsolutePosition?.x;
      if (Number.isFinite(beat) && Number.isFinite(x)) at.set(beat, Math.min(at.get(beat) ?? Infinity, x));
    }
    x0 = Math.min(x0, ps.AbsolutePosition.x + ps.BorderLeft);
    x1 = Math.max(x1, ps.AbsolutePosition.x + ps.BorderRight);
    y0 = Math.min(y0, ps.AbsolutePosition.y + ps.BorderTop);
    y1 = Math.max(y1, ps.AbsolutePosition.y + ps.BorderBottom);
  }
  if (x0 === Infinity) return null;
  const pad = 6;
  const svg = view.div.querySelector("svg");
  const ox = svg ? svg.getBoundingClientRect().left - view.div.getBoundingClientRect().left : 0;
  const oy = svg ? svg.getBoundingClientRect().top - view.div.getBoundingClientRect().top : 0;
  const stops = [...at].sort((a, b) => a[0] - b[0]).map(([beat, x]) => [beat, ox + x * unit]);
  return { x: ox + x0 * unit, y: oy + y0 * unit - pad, w: (x1 - x0) * unit, h: (y1 - y0) * unit + 2 * pad, lead: lead * unit, stops };
}

function place(el, { x, y, w, h }) {
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  el.hidden = false;
}

function followRead(beat, playing = true) {
  if ($("read-view").hidden || !readViews.length) return;
  const bar = barAt(beat);
  const view = readViews[bar.sheet];
  const box = view && readBarBox(view, bar.sheetBar);
  if (!box) return;
  if (bar !== readBar) {
    for (const v of readViews) v.bar.hidden = v.playhead.hidden = true;
    place(view.bar, box);
    readBar = bar;
    if (playing) keepInView(view.bar);
  }
  if (!playing) return;
  // From note to note as each sounds (notes aren't evenly spaced: moving
  // evenly through the bar ran ahead, fell behind and jumped at the bar line).
  const along = Math.min(bar.length, Math.max(0, beat - bar.start));
  const points = [[0, box.x + box.lead], ...box.stops.filter(([b, x]) => b > 0 && b < bar.length && x > box.x + box.lead), [bar.length, box.x + box.w]];
  if (box.stops[0]?.[0] === 0) points[0][1] = Math.max(points[0][1], box.stops[0][1]);
  for (let k = 1; k < points.length; k++) points[k][1] = Math.max(points[k][1], points[k - 1][1]); // only ever forward
  const next = points.findIndex(([b]) => b > along);
  const i = Math.max(0, (next === -1 ? points.length - 1 : next) - 1);
  const [[b0, x0], [b1, x1]] = [points[i], points[i + 1] ?? points[i]];
  const x = b1 > b0 ? x0 + ((x1 - x0) * (along - b0)) / (b1 - b0) : x0;
  place(view.playhead, { x: x - 1.5, y: box.y, w: 3, h: box.h });
}

// homr numbers each page's bars from 1; renumber to match the bar counter.
// (A bar left out of the score, on a staff made up, has the number of the one before.)
function numberBars(xml, sheet) {
  const bars = score.measures.filter((b) => b.sheet === sheet);
  const first = bars[0]?.number ?? 1;
  const kept = new Set(bars.map((b) => b.sheetBar));
  const last = Math.max(...kept);
  const out = (i) => Array.from({ length: Math.min(i, last) + 1 }, (_, k) => k).filter((k) => !kept.has(k)).length;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  for (const part of doc.querySelectorAll("part")) {
    [...part.children].filter((m) => m.tagName === "measure").forEach((m, i) => m.setAttribute("number", Math.max(first, first + i - out(i))));
  }
  return new XMLSerializer().serializeToString(doc);
}

// Tap a bar in the As read view to start from it.
function pickReadBar(sheet, e) {
  const view = readViews[sheet];
  const r = view.div.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  let best = null;
  let bestDist = Infinity;
  for (const bar of score.measures) {
    if (bar.sheet !== sheet) continue;
    const b = readBarBox(view, bar.sheetBar);
    if (!b) continue;
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    if (dx * dx + dy * dy < bestDist) [best, bestDist] = [bar, dx * dx + dy * dy];
  }
  if (!best) return;
  $("from-bar").value = best.number;
  if (Number($("to-bar").value) < best.number) $("to-bar").value = score.measures.length;
  $("from-bar").onchange();
}

// Where you are: the playing position, else where you paused, else the start bar.
const currentBeat = () => (player?.playing ? player.position() : resumeAt?.beat ?? barRange()[0]);

function setView(view) {
  const pages = view === "pages";
  $("follow").hidden = !pages;
  $("read-view").hidden = pages;
  const t = $("view-toggle");
  t.classList.toggle("on-read", !pages);
  $("view-toggle-label").textContent = pages ? "As read" : "Pages";
  t.setAttribute("aria-label", pages ? "Show the music as read" : "Show your pages");
  if (pages) {
    followedBar = null;
    follow(currentBeat(), !!player?.playing);
  } else {
    renderRead();
    readBar = null;
    followRead(currentBeat(), !!player?.playing);
  }
  revealCurrentBar();
}
// Landscape view: the music fills the screen, for following it on a phone held
// sideways (the controls go down the side). A phone or tablet also goes full screen, and an Android phone turns
// sideways by itself; an iPhone can't do either, so it says to turn the phone.
// Leaving full screen (Esc, Back) or the score turns it off.
function setBig(on) {
  if (document.body.classList.contains("big") === on) return;
  document.body.classList.toggle("big", on);
  $("big").setAttribute("aria-pressed", on);
  // (the Android app turns the screen itself: a web view has no full screen to ask for)
  if (NATIVE && deviceKind === "Android") window.PartsongNativeReader.sideways?.(on);
  else if (on && matchMedia("(pointer: coarse)").matches) {
    document.documentElement
      .requestFullscreen?.({ navigationUI: "hide" })
      .then(() => screen.orientation?.lock?.("landscape"))
      .catch(() => {});
  }
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  // "As read" is drawn at the width there was: draw it again at the new one.
  if (osmdFor) {
    osmdFor = null;
    if (!$("practice").hidden && !$("read-view").hidden) setView("read");
  }
}
$("big").onclick = () => {
  const on = !document.body.classList.contains("big");
  setBig(on);
  if (on) track("landscape view");
};
// Leaving full screen with Esc or Back turns it off; switching apps (which
// leaves full screen on Android) doesn't.
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.visibilityState === "visible") setBig(false);
});

$("view-toggle").onclick = () => setView($("read-view").hidden ? "read" : "pages");

// Scrolls the highlighted bar of the visible view into the middle of the screen.
function revealCurrentBar() {
  const bar = barAt(currentBeat());
  const el = $("read-view").hidden ? pageViews[bar.page]?.bar : readViews[bar.sheet]?.bar;
  if (el && el.style.display !== "none" && !el.hidden) el.scrollIntoView({ block: "center" });
}

// Draws the recognised MusicXML with OSMD, loaded on first use.
let osmdLoaded;
let osmdFor = null; // the score currently drawn
async function renderRead() {
  if (osmdFor === current) return;
  const entry = (osmdFor = current);
  $("osmd").replaceChildren();
  readViews = [];
  readBar = null;
  osmdLoaded ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = OSMD_URL;
    s.onload = resolve;
    s.onerror = () => {
      osmdLoaded = null;
      reject(new Error("Couldn't load the score viewer (offline?)"));
    };
    document.head.append(s);
  });
  try {
    await osmdLoaded;
    for (const xml of entry.pages) {
      // Draw a page at a time so playback and scrolling get a turn in between.
      await new Promise((r) => setTimeout(r, 0));
      if (osmdFor !== entry) return; // another score was opened meanwhile
      const div = document.createElement("div");
      div.className = "read-page";
      $("osmd").append(div);
      const osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(div, {
        autoResize: false,
        drawTitle: false,
        drawPartNames: false,
      });
      osmd.EngravingRules.UseXMLMeasureNumbers = true;
      const sheet = readViews.length;
      try {
        await osmd.load(numberBars(xml, sheet));
        // An imported file is drawn like its printed page, scaled to the
        // screen: four bars a line, as CPDL's PDF has, not two. A score the
        // app read keeps the larger size, to check its notes by.
        osmd.zoom = entry.images?.length ? 0.6 : Math.min(1, ($("osmd").clientWidth || innerWidth - 32) / 1100);
        osmd.render();
      } catch (e) {
        // One page the viewer can't draw shouldn't hide the others.
        div.replaceChildren();
        div.className = "read-page read-failed muted";
        div.textContent = `Page ${sheet + 1} can't be shown here (${e.message}). It still plays.`;
        readViews.push({ osmd: null, div, bar: readMark("read-bar"), playhead: readMark("read-playhead") });
        continue;
      }
      const view = { osmd, div, bar: readMark("read-bar"), playhead: readMark("read-playhead") };
      div.append(view.bar, view.playhead);
      div.onclick = (e) => pickReadBar(sheet, e);
      readViews.push(view);
    }
    showBar(currentBeat());
    if (!$("read-view").hidden) revealCurrentBar();
  } catch (e) {
    osmdFor = null;
    $("osmd").textContent = e.message;
  }
}

if ("serviceWorker" in navigator && location.hostname !== "localhost" && !NATIVE) { // (the app has none: its files are in it)
  // Some browsers refuse (seen: Android, "Rejected"; an in-app browser or a
  // private mode). Partsong works without it, only not offline: counted, not shown.
  navigator.serviceWorker.register("sw.js").catch((e) => track(`no-service-worker (${deviceTag}): ${failureReason(e)}`));
}

// Where problem reports are looked at: #reports=<the team's code> lets this
// device open the pages sent with one (offerImport), #reports=off stops it.
// Only the code's SHA-256 is here.
const REPORTS_CODE = "2ddf9ff9dd247099b55ecccef3b2636ca1f9a7269f1fe91e2ce8ddcc3b88a49e";
async function reportsSwitch() {
  const typed = location.hash.slice("#reports=".length);
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const code = decodeURIComponent(typed);
    if (code === "off") localStorage.removeItem("partsong.reports");
    else {
      const hex = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)))].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (hex !== REPORTS_CODE) return;
      localStorage.setItem("partsong.reports", code); // (kept: it's what lets this device remove a reported score, offerRemoval)
    }
    showNotice(code === "off" ? "Pages from problem reports no longer open on this device." : "Pages from problem reports now open on this device.");
  } catch {} // (a code that can't be read, or no storage: nothing changes, and nothing is said)
}
if (location.hash.startsWith("#reports=")) {
  renderLibrary().then(reportsSwitch);
} else if (location.hash.startsWith("#s=")) {
  renderLibrary().then(() => receiveFromRelay());
} else if (/^#(receive|import=)/.test(location.hash)) {
  renderLibrary().then(receiveFromPage);
} else if (location.hash.startsWith("#url=")) {
  renderLibrary().then(receiveFromUrl);
} else if (new URLSearchParams(location.search).has("inbox")) {
  history.replaceState(null, "", location.pathname);
  renderLibrary()
    .then(() => openInbox(true))
    .catch((e) => showError(`Couldn't open the shared file: ${e.message}`));
} else if (new URLSearchParams(location.search).has("open-file")) {
  // The files themselves come through launchQueue (above).
  history.replaceState(null, "", location.pathname);
  renderLibrary();
} else {
  // A share whose launch never finished (e.g. stuck offline) is still waiting.
  renderLibrary().then(async () => (await openInbox()) === false && resumeUnfinished());
}
prefetchReader();
countReturn();

// PDFs opened with Partsong from the system's "Open with" (manifest
// file_handlers: desktop Chrome/Edge, and Android where Chrome supports it):
// a score file is offered, an ordinary PDF starts a new scan.
window.launchQueue?.setConsumer(async ({ files: handles }) => {
  const scans = [];
  for (const handle of handles ?? []) {
    const f = await handle.getFile();
    const shared = await readScoreFile(f).catch(() => null);
    if (shared) {
      track("receive: file");
      await offerImport(shared);
    } else scans.push(f);
  }
  if (scans.length && !busyReading()) {
    loadScan();
    await addFiles(scans);
  }
});

// A link tapped while Partsong is already open (e.g. the installed app) only
// changes the #fragment, without reloading.
addEventListener("hashchange", () => {
  if (location.hash.startsWith("#reports=")) reportsSwitch();
  else if (location.hash.startsWith("#s=")) receiveFromRelay();
  else if (/^#(receive|import=)/.test(location.hash)) receiveFromPage();
  else if (location.hash.startsWith("#url=")) receiveFromUrl();
});

// ---------- The overlays as dialogs, for a keyboard or a screen reader ----------
// While one is open the page behind is inert (not reached by Tab or read
// out), it takes the focus and gives it back as it closes, and Escape closes
// it (as its own Close or No does). Whatever shows or hides them, this follows
// their `hidden`.
const DIALOGS = [...document.querySelectorAll('body > [role="dialog"], body > [role="alertdialog"]')];
let dialogOpener = null;
function dialogsChanged() {
  const top = DIALOGS.filter((d) => !d.hidden).at(-1);
  for (const el of document.body.children) {
    if (el.tagName !== "SCRIPT" && el.id !== "error-toast" && el !== top) el.inert = !!top;
  }
  if (top) top.inert = false;
  if (top && !top.contains(document.activeElement)) {
    dialogOpener ??= document.activeElement;
    top.focus({ preventScroll: true });
  } else if (!top && dialogOpener) {
    if (dialogOpener.isConnected) dialogOpener.focus({ preventScroll: true });
    dialogOpener = null;
  }
}
for (const d of DIALOGS) {
  d.setAttribute("aria-modal", "true");
  d.tabIndex = -1;
  new MutationObserver(dialogsChanged).observe(d, { attributes: true, attributeFilter: ["hidden"] });
}
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const top = DIALOGS.filter((d) => !d.hidden).at(-1);
  if (top) (top.querySelector('[id$="-close"], [id$="-no"]') ?? top.querySelector("button"))?.click();
  else if (!$("panel").hidden) setPanel(false);
});
