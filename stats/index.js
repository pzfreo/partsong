// Partsong's analytics page: the counts "check goat" looks at (GoatCounter)
// and the problem log (D1), on one page behind a password (HTTP Basic auth,
// any user name). See wrangler.toml for the secrets.
const GOAT = "https://partsong.goatcounter.com/api/v0/";
const CACHE_SECS = 300;

export default {
  async fetch(request, env, ctx) {
    if (!(await allowed(request, env))) {
      return new Response("Password needed", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Partsong stats", charset="UTF-8"', ...PRIVATE } });
    }
    const url = new URL(request.url);
    if (url.pathname !== "/") return new Response("Not found", { status: 404, headers: PRIVATE });
    const days = [7, 14, 28].includes(+url.searchParams.get("days")) ? +url.searchParams.get("days") : 7;
    try {
      // GoatCounter failing doesn't hide the reports and the problem log: the page says what it answered.
      const goatOrNot = goatHits(env, ctx, days).catch((e) => ({ ...period(days), hits: [], failed: e.message }));
      const [hits, problems, reports] = await Promise.all([goatOrNot, problemLog(env), problemReports(env, days)]);
      return new Response(page(days, hits, problems, reports), { headers: { "Content-Type": "text/html; charset=utf-8", ...PRIVATE } });
    } catch (e) {
      return new Response("Couldn't fetch the stats: " + e.message, { status: 502, headers: PRIVATE });
    }
  },
};

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };

async function allowed(request, env) {
  const m = /^Basic (.+)$/.exec(request.headers.get("Authorization") || "");
  if (!m || !env.PASSWORD) return false;
  let given;
  try { given = atob(m[1]).split(":").slice(1).join(":"); } catch { return false; }
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, env.PASSWORD].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

// Every path and event, day by day, for the last `days` days (UTC). Fetched a
// week at a time: paging uses exclude_paths, and GoatCounter refuses the URL
// after ~900 ids (a fortnight's worth). Weeks are kept a while (the current
// one a few minutes, past ones 6 hours) so reloading doesn't run into GoatCounter's rate limit.
async function goat(env, u) {
  let why;
  for (let t = 0; t < 4; t++) {
    const r = await fetch(GOAT + u, { headers: { Authorization: "Bearer " + env.GOATCOUNTER_KEY } });
    if (r.status === 401 || r.status === 403) throw new Error("GoatCounter refused the key");
    why = String(r.status);
    if (!r.ok) {
      // What came back, so a failure on Cloudflare's side can be told from GoatCounter's.
      const body = (await r.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 120);
      why += ` from ${r.headers.get("server") || "?"}, ray ${r.headers.get("cf-ray") || "none"}, URL ${(GOAT + u).length} chars${body ? `: ${body}` : ""}`;
      console.log("GoatCounter", why);
    }
    if (r.ok) {
      const d = await r.json().catch((e) => { why += ": " + e.message; });
      if (d) return d;
    }
    await new Promise((res) => setTimeout(res, 1500 * (t + 1)));
  }
  throw new Error(`GoatCounter didn't answer (${why})`);
}

async function week(env, ctx, start, end, secs) {
  const key = new Request(`https://stats.cache/week/${start}/${end}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const hits = await span(env, start, end);
  ctx.waitUntil(caches.default.put(key, new Response(JSON.stringify(hits), { headers: { "Cache-Control": `max-age=${secs}` } })));
  return hits;
}

// Paging lists the paths already fetched in the URL. Since about 17 Dec 2026 a URL of
// 9,117 characters gets no answer (520 on Cloudflare, "fetch failed" in Node), so a
// span whose list grows past MAX_EXCLUDED ids (about 6,100 characters) is fetched as two halves.
const MAX_EXCLUDED = 600;
async function span(env, start, end) {
  const hits = [];
  const seen = [];
  for (let page = 0; page < 15; page++) {
    const days = (Date.parse(end) - Date.parse(start)) / 864e5;
    if (seen.length > MAX_EXCLUDED && days > 1) {
      const mid = new Date(Date.parse(start) + Math.floor(days / 2) * 864e5).toISOString().slice(0, 10);
      return [...(await span(env, start, mid)), ...(await span(env, mid, end))];
    }
    const d = await goat(env, `stats/hits?start=${start}&end=${end}&limit=100&daily=true${seen.length ? "&exclude_paths=" + seen.join(",") : ""}`);
    for (const h of d.hits) {
      seen.push(h.path_id);
      // Only the span's own days: GoatCounter returns its end day too (empty, or nearly).
      hits.push({ path: h.path, days: Object.fromEntries(h.stats.filter((x) => x.day >= start && x.day < end).map((x) => [x.day, x.daily])) });
    }
    if (!d.more || !d.hits.length) break;
  }
  return hits;
}

const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const period = (days) => ({ start: day(1 - days), end: day(1) });

async function goatHits(env, ctx, days) {
  const byPath = new Map();
  // Today, the period's full days before it, and the same number of days before
  // those (for the comparison in the Coming back and Sharing tiles).
  for (let w = 0; w < Math.ceil((2 * days + 1) / 7); w++) {
    for (const h of await week(env, ctx, day(-7 * w - 6), day(-7 * w + 1), w ? 6 * 3600 : CACHE_SECS)) {
      const row = byPath.get(h.path) || { path: h.path, days: {} };
      // Only the week's own days: the next week's fetch ends at its first day, which
      // GoatCounter returns too (empty, or nearly), and that overwrote the real count.
      const start = day(-7 * w - 6), end = day(-7 * w + 1);
      for (const [d, n] of Object.entries(h.days)) if (d >= start && d < end) row.days[d] = n;
      byPath.set(h.path, row);
    }
  }
  return { ...period(days), hits: [...byPath.values()] };
}

async function problemLog(env) {
  const { results } = await env.LOG.prepare(
    "SELECT at, visit, kind, version, device, stage, message FROM log WHERE at > ? ORDER BY at DESC LIMIT 200",
  ).bind(Date.now() - 2 * 864e5).all();
  return results;
}

// The reports singers sent (Report a problem; relay, POST /report): this period and the one before.
async function problemReports(env, days) {
  try {
    const { results } = await env.LOG.prepare(
      "SELECT at, day, version, device, said, link IS NOT NULL AND link != '' AS score, contact IS NOT NULL AND contact != '' AS reply FROM report WHERE at > ? AND device != 'Test' ORDER BY at DESC LIMIT 300",
    ).bind(Date.now() - (2 * days + 1) * 864e5).all();
    return results;
  } catch {
    return []; // (the table came with the relay's v486)
  }
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Laid out by four questions: is it growing, does reading work, do people come
// back, does it spread. Then problems, and the rest folded away under More.
// Nothing with no counts in the period is shown (a version, a device, a step).
function page(days, { start, hits: raw, failed: goatFailed }, problems, reports = []) {
  // The apps' counts begin "app: " and an app's opening is a visit to /app.
  // Everywhere but the tables by platform, the site and the apps are counted together.
  const merged = new Map();
  for (const h of raw) {
    const path = h.path === "/app" ? "/" : h.path.replace(/^app: /, "");
    const row = merged.get(path) || { path, days: {} };
    for (const [d, n] of Object.entries(h.days)) row.days[d] = (row.days[d] || 0) + n;
    merged.set(path, row);
  }
  const hits = [...merged.values()];
  // A platform: the kind of device, and for phones and tablets whether it's the browser or the app.
  const platform = (device, app) => (app ? `${device} (app)` : /^(Android|iPhone|iPad)$/.test(device) ? `${device} (browser)` : device);
  const dayList = [];
  for (let d = Date.parse(start); dayList.length < days; d += 864e5) dayList.push(new Date(d).toISOString().slice(0, 10));
  const total = (h) => dayList.reduce((n, d) => n + (h.days[d] || 0), 0);
  const sum = (test, d) => hits.filter((h) => test(h.path)).reduce((n, h) => n + (d ? h.days[d] || 0 : total(h)), 0);
  const is = (p) => (path) => path === p;
  const starts = (p) => (path) => path.startsWith(p);
  const DAY3 = /^use: day (3|4–5|6–10|11–20|21–50|51\+)$/;

  // Tiles that compare: the last `days` full days (to yesterday, so a part day
  // doesn't count) against the `days` before them. Same weekdays in both, so
  // weekly counts (regulars count on a device's first open of the week) compare fairly.
  const back = (n) => new Date(Date.parse(dayList.at(-1)) - n * 864e5).toISOString().slice(0, 10);
  const cur = Array.from({ length: days }, (_, i) => back(days - i));
  const prev = Array.from({ length: days }, (_, i) => back(2 * days - i));
  const sumIn = (test, list) => hits.filter((h) => test(h.path)).reduce((n, h) => n + list.reduce((m, d) => m + (h.days[d] || 0), 0), 0);
  const short = (d) => new Date(d + "T12:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const period = (list) => `${short(list[0])}–${short(list.at(-1))}`;
  // [name, test, first day counted, hover text, shown value (default: the count)]
  const compare = (list) => `<div class="tiles">${list.map(([name, test, from, title, show]) => {
    const n = sumIn(test, cur), p = sumIn(test, prev);
    const was = prev.at(-1) < from ? "not counted before" : prev[0] < from ? `${p} before (counted from ${short(from)})` : !p ? `${p} before` : `${p} before · ${n >= p ? "+" : "−"}${Math.round((Math.abs(n - p) / p) * 100)}%`;
    return `<div class="tile"${title ? ` title="${esc(title)}"` : ""}><div class="v">${show ? show(n) : n}</div><div class="l">${name}</div><div class="was">${was}</div></div>`;
  }).join("")}</div>`;
  const vs = `<p class="sub">${period(cur)}, against ${period(prev)} (full days, UTC)</p>`;

  // The headline: the few numbers that say how Partsong is doing, against the period before.
  const tile = (name, n, p, title, fmt = (x) => x) => {
    const was = p == null ? "" : !p ? `${fmt(p)} before` : `${fmt(p)} before · ${n >= p ? "+" : "−"}${Math.round((Math.abs(n - p) / p) * 100)}%`;
    return `<div class="tile"${title ? ` title="${esc(title)}"` : ""}><div class="v">${fmt(n)}</div><div class="l">${name}</div><div class="was">${was}</div></div>`;
  };
  const both = (test) => [sumIn(test, cur), sumIn(test, prev)];
  const tries = (list) => sumIn(is("read-ok"), list) + sumIn(is("read-failed"), list);
  const rate = (list) => (tries(list) ? sumIn(is("read-ok"), list) / tries(list) : null);
  const reportsIn = (list) => reports.filter((r) => list.includes(r.day)).length;
  const headline = `${vs}<div class="tiles">${[
    tile("New devices", ...both(is("use: day 1")), "A device's first day"),
    tile("Regular devices", ...both(is("use: regular this week")), "Used on 3+ days; counted once in each calendar week"),
    tile("Reads that worked", ...both(is("read-ok"))),
    rate(cur) == null ? "" : `<div class="tile" title="${esc(`${sumIn(is("read-ok"), cur)} of ${tries(cur)} reads that finished`)}"><div class="v">${Math.round(rate(cur) * 100)}%</div><div class="l">Reads that worked, of those that finished</div><div class="was">${rate(prev) == null ? "" : `${Math.round(rate(prev) * 100)}% before`}</div></div>`,
    tile("Scores played", ...both(is("play"))),
    tile("Shares sent", ...both((p) => p === "share" || p === "share-pdf"), "A link or a PDF"),
    tile("New devices that came by a share", ...both((p) => /^first-day \([^)]+\): shared link opened$/.test(p)), "Opened a shared link on their first day"),
    // (Live, so today counts: the days shown, against the same number before them.)
    tile("Problem reports", reportsIn(dayList), reportsIn(dayList.map((d) => new Date(Date.parse(d) - days * 864e5).toISOString().slice(0, 10))), "Sent from Report a problem (one tap since v486, 13 Dec). Up to now, today included"),
  ].join("")}</div>
  <p class="note">The site and the apps together. A phone that has used the site and then the app counts as two devices: nothing links them.</p>`;

  // Day by day. A column is a count, with a bar scaled to its busiest day, or a
  // share of another count ("of"), with a bar out of 100 and the counts on hover.
  const visits = (d) => sum(is("/"), d);
  const ok = (d) => sum(is("read-ok"), d);
  const failed = (d) => sum(is("read-failed"), d);
  const finished = (d) => ok(d) + failed(d);
  const cols = [
    { name: "Visits", f: visits },
    { name: "Reads", sub: "worked", f: ok },
    { name: "Plays", f: (d) => sum(is("play"), d) },
    { name: "New devices", sub: "% of visits", f: (d) => sum(is("use: day 1"), d), of: visits, unit: "new devices", ofUnit: "visits" },
    { name: "Back, 3+ days", f: (d) => sum((p) => DAY3.test(p), d) },
    { name: "Failed", f: failed },
    { name: "Restarts", sub: "per 100 tries", f: (d) => sum(starts("read-restarted"), d) + sum(starts("read-gave-up"), d), of: finished, unit: "restarts", ofUnit: "tries", plain: true },
    { name: "Shares", f: (d) => sum(is("share"), d) },
    { name: "Links opened", f: (d) => sum(is("receive: link"), d) },
  ];
  // [shown value (count, or share 0..1), count, of] per column for a day (undefined: the whole period)
  const cells = (d) => cols.map((c) => {
    const n = c.f(d);
    if (!c.of) return [n, n];
    const of = c.of(d);
    return [of ? n / of : null, n, of];
  });
  const perDay = dayList.slice().reverse().map((d) => [d, cells(d)]);
  const most = cols.map((c, i) => (c.of ? 1 : Math.max(1, ...perDay.map(([, x]) => x[i][0]))));
  const cell = ([v, n, of], i, bar = true) => {
    const c = cols[i];
    const shown = !c.of ? v || "" : v == null ? "" : `${Math.round(v * 100)}${c.plain ? "" : "%"}`;
    const w = Math.min(100, Math.round(((v ?? 0) / most[i]) * 100));
    return `<td class="n${bar ? " bar" : ""}"${bar ? ` style="--w:${w}%"` : ""}${c.of ? ` title="${esc(`${n} ${c.unit} of ${of || 0} ${c.ofUnit}`)}"` : ""}><b>${shown}</b></td>`;
  };
  const daily = `<table class="daily"><thead><tr><th>Day</th>${cols.map((c) => `<th class="n">${c.name}${c.sub ? `<br><span class="u">${c.sub}</span>` : ""}</th>`).join("")}</tr></thead><tbody>${perDay
    .map(([d, c]) => `<tr><td class="nw">${new Date(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</td>${c.map((x, i) => cell(x, i)).join("")}</tr>`)
    .join("")}</tbody><tfoot><tr><th>All ${dayList.length} days</th>${cells().map((x, i) => cell(x, i, false)).join("")}</tr></tfoot></table>
  <p class="note">Bars on counts are scaled to the column's busiest day; bars on shares are out of 100. Tries: reads that worked or failed. A read can restart more than once, and a read that gave up isn't a try, so restarts can pass 100. Failed includes pages with no music found. Hover a share for the counts behind it.</p>`;

  // Does reading work, by platform: "read-ok (iPhone v326): low memory", "app: read-failed (Android 408_b48)",
  // and how the reader ran on reads that worked (from v488): "read-speed (Android): GPU, cores, 20–39 s a page".
  const BANDS = ["0–9", "10–19", "20–39", "40–79", "80–159", "160+"];
  const blank = () => ({ ok: 0, low: 0, failed: 0, restarted: 0, gpu: 0, gaveUp: 0, cpu: 0, one: 0, timed: 0, bands: {} });
  const byPlatform = new Map();
  const byVersion = new Map();
  const at = (map, k) => map.get(k) || map.set(k, blank()).get(k);
  for (const h of raw) {
    const n = total(h);
    if (!n) continue;
    const m = /^(app: )?(read-ok|read-failed|read-restarted|read-gave-up) \((\S+) (\S+)\)(.*)$/.exec(h.path);
    if (m && !(m[2] === "read-failed" && m[5])) { // (a failure is also counted with its reason)
      const f = m[2] === "read-ok" ? (m[5] ? "low" : "ok") : m[2] === "read-failed" ? "failed" : "restarted";
      at(byPlatform, platform(m[3], m[1]))[f] += n;
      at(byVersion, `${m[4]}${m[1] ? " (app)" : ""}`)[f] += n;
    }
    const sp = /^(app: )?read-speed \((\S+)\): (GPU gave up|GPU|CPU|the app's reader)(?:, (cores|1 core))?, (\S+) s a page$/.exec(h.path);
    if (sp) {
      const r = at(byPlatform, platform(sp[2], sp[1]));
      r.timed += n;
      r[{ GPU: "gpu", "GPU gave up": "gaveUp", CPU: "cpu" }[sp[3]]] += n; // (the app's reader says neither)
      if (sp[4] === "1 core") r.one += n;
      r.bands[sp[5]] = (r.bands[sp[5]] || 0) + n;
    }
  }
  const reads = (r) => r.ok + r.low + r.failed + r.restarted;
  const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : "");
  // The band the middle read fell in.
  const typical = (r) => {
    let seen = 0;
    for (const b of BANDS) if ((seen += r.bands[b] || 0) * 2 >= r.timed && r.timed) return `${b} s`;
    return "";
  };
  const vnum = (v) => Number((/^v?(\d+)/.exec(v) || [0, 0])[1]);
  const num = (n, bad) => `<td class="n${bad && n ? " bad" : ""}">${n || ""}</td>`;
  // (The columns that matter most come first: a phone shows only the left of a table.)
  const readRows = (rows, speed) => rows.map(([k, r]) => `<tr><td>${esc(k)}</td><td class="n"><b>${pct(r.ok + r.low, r.ok + r.low + r.failed)}</b></td>${num(r.ok + r.low)}${num(r.failed, true)}${num(r.restarted, true)}${
    speed ? `<td class="n nw">${typical(r)}</td><td class="n">${r.timed ? pct(r.gpu, r.gpu + r.gaveUp + r.cpu) : ""}</td>` : ""}${num(r.low)}${speed ? `${num(r.gaveUp, true)}${num(r.one)}` : ""}</tr>`).join("");
  const readHead = (first, speed) => `<thead><tr><th>${first}</th><th class="n">Worked</th><th class="n">Read</th><th class="n">Failed</th><th class="n">Restarted</th>${
    speed ? `<th class="n">A page took</th><th class="n">On the GPU</th>` : ""}<th class="n">Low memory</th>${speed ? `<th class="n">GPU gave up</th><th class="n">One core</th>` : ""}</tr></thead>`;
  const platforms = [...byPlatform].filter(([, r]) => reads(r) || r.timed).sort((a, b) => reads(b[1]) - reads(a[1]));
  // Versions: the newest five with reads, the rest as one row.
  const vs5 = [...byVersion].filter(([, r]) => reads(r)).sort((a, b) => vnum(b[0]) - vnum(a[0]) || a[0].localeCompare(b[0]));
  const older = vs5.slice(5).reduce((sum, [, r]) => { for (const k of ["ok", "low", "failed", "restarted"]) sum[k] += r[k]; return sum; }, blank());
  const versionRows = [...vs5.slice(0, 5), ...(vs5.length > 5 ? [[`Older (${vs5.length - 5} versions)`, older]] : [])];
  const reading = platforms.length
    ? `<table>${readHead("Platform", true)}<tbody>${readRows(platforms, true)}</tbody></table>
  <p class="note">Worked: of the reads that finished (read or failed); a restart is a step on the way, not an end. Low memory: reads that worked in low-memory mode. The time and GPU columns are from v488 on, for reads of the singer's own pages by the photo reader, start to finish: the share that ran on the GPU, those that started on it and fell back, those that could use only one processor core, and the time the middle read took for one page. The apps' own reader reports only the time.</p>
  <details><summary>By version (${vs5.length})</summary><table>${readHead("Version", false)}<tbody>${readRows(versionRows, false)}</tbody></table></details>`
    : "<p>No reads in the period.</p>";

  // Reads by singer (from v372): "read-outcome (new|experienced): ok" etc. Ok, failed,
  // no music and gave up end a read; restarted and out of memory are steps on the way.
  const OUT = ["ok", "failed", "no music", "gave up", "restarted", "out of memory"];
  const bySinger = ["new", "experienced"].map((who) => [who, OUT.map((o) => sum(is(`read-outcome (${who}): ${o}`)))]);
  const singers = `<table><thead><tr><th>Singer</th><th class="n">Ended badly</th><th class="n">Read</th><th class="n">Failed</th><th class="n">No music</th><th class="n">Gave up</th><th class="n">Restarted</th><th class="n">Out of memory</th></tr></thead><tbody>${bySinger
    .map(([who, [ok, f, nm, gu, rs, oom]]) => `<tr><td>${who === "new" ? "New" : "Experienced"}</td><td class="n" title="${esc(`${f + nm + gu} of ${ok + f + nm + gu} reads`)}"><b>${pct(f + nm + gu, ok + f + nm + gu)}</b></td><td class="n">${ok || ""}</td>${[f, nm, gu, rs, oom].map((n) => `<td class="n ${n ? "bad" : ""}">${n || ""}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>
  <p class="note">Experienced: the device has read a score of its own and pressed play on one; new: not yet. Not the sample or reading again. A read ends read, failed, no music or gave up; it can restart or run out of memory on the way, so those are steps, not reads. Ended badly: failed, no music or gave up, of all reads that ended. From v372 (27 Nov); plays weren't stored before, so for the first weeks "new" includes some returning singers.</p>`;

  // Regular users: a device passes "use: day 2" and "use: day 3" once each.
  const USE = "2026-11-04";
  const regular = `${vs}${compare([
    ["New devices", is("use: day 1"), USE],
    ["Came back a 2nd day", is("use: day 2"), USE],
    ["Reached a 3rd day", is("use: day 3"), USE],
    ["Days used by devices on day 3+", (p) => DAY3.test(p), USE],
    ["Regular devices", is("use: regular this week"), "2026-11-26"],
  ])}
  <p class="note">Each device counts once a day; nothing links one device's days together. "Reached a 3rd day" counts each device once. Regular users active in the period lie between the busiest single day and the last figure. "Regular devices": a device used on 3+ days counts itself once in each calendar week (Monday to Sunday) it is opened in, so compare a period with the one before it (same weekdays) rather than reading it alone, and browsers that block counting are missed. It starts from 26 Nov.</p>`;

  // Sharing: what reaches people, and whether it brings new devices (from v383/v384, 1 Dec).
  const tiles = (list) => `<div class="tiles">${list.map(([n, v, t]) => `<div class="tile"${t ? ` title="${esc(t)}"` : ""}><div class="v">${v}</div><div class="l">${n}</div></div>`).join("")}</div>`;
  // Day-1 share counts began on 1 Dec: compare them with new devices from then on.
  const FROM = "2026-12-01";
  const newDevices = sumIn(is("use: day 1"), cur.filter((d) => d >= FROM));
  const firstDay = (step) => (p) => /^first-day \([^)]+\): /.test(p) && p.endsWith(": " + step);
  const ofNew = (n) => `${n}${newDevices ? ` <span class="u">${pct(n, newDevices)}</span>` : ""}`;
  const RECEIVE = "2026-11-08", SHARE = "2026-10-04", FIRST = "2026-12-02";
  const sharing = `${vs}${compare([
    ["Shares sent (link or PDF)", (p) => p === "share" || p === "share-pdf", SHARE],
    ["Recordings made", is("share-audio"), SHARE],
    ["Links opened", is("receive: link"), RECEIVE],
    ["Shared scores added", is("receive-added"), RECEIVE],
    ["Shared scores played", starts("play-received"), RECEIVE],
  ])}
  <h3>New devices that came by a share <span class="u">(% of ${newDevices} new devices${cur[0] < FROM ? " since 1 Dec" : ""})</span></h3>${compare([
    ["Opened a shared link on day 1", firstDay("shared link opened"), FROM, "", ofNew],
    ["Added it", firstDay("shared score added"), FROM, "", ofNew],
    ["Played it", firstDay("shared score played"), FROM, "", ofNew],
  ])}
  <h3>Devices sharing for the first time</h3>${compare([
    ["Came on their own", is("first-share: came on its own"), FIRST, "Search, AI, word of mouth: not by a shared link or score on their first day"],
    ["Came by a share", is("first-share: came by a share"), FIRST],
    ["Used before 1 Dec", is("first-share: device from before"), FIRST, "How they came isn't known"],
  ])}
  <h3>Getting Partsong and passing it on</h3>${compare([
    ["Installed from the browser", is("install"), SHARE, "Chrome and Edge only: an iPhone's Add to Home Screen can't be counted"],
    ["App installed", starts("install ("), "2026-12-10", "The app's first opening on a phone"],
    ["App updated", starts("update ("), "2026-12-10", "Its first opening under a new build"],
    ["Partsong passed on", starts("share-app: "), "2026-11-29", "Share Partsong on the home screen and About: shared, or the link copied"],
  ])}
  <p class="note">Shares sent counts each share; links opened counts each opening (one link can be opened by several singers, or twice by one). Day-1 counts are a device's first day before it has read a score of its own. "Came on their own" sharing is Partsong spreading to a new choir; "came by a share" is a choir passing it round. From 1 Dec.</p>`;

  // The practice screen (v476, 11 Dec): what gets used, each counted once per opening of a score.
  const PRACTICE = "2026-12-11";
  const pr = (what) => is(`practice: ${what}`);
  // Set against the scores played on the same days (from 11 Dec, as Sharing does with new devices).
  const played = sumIn(is("play"), cur.filter((d) => d >= PRACTICE));
  const ofPlayed = (n) => `${n}${played ? ` <span class="u">${pct(n, played)}</span>` : ""}`;
  const P = (name, what) => [name, pr(what), PRACTICE, "", ofPlayed];
  const practice = `${vs}
  <h3>Sheets opened <span class="u">(% of ${played} scores played${cur[0] < PRACTICE ? " since 11 Dec" : ""})</span></h3>${compare([
    P("Your part", "part sheet"), P("Tempo", "tempo sheet"), P("Mix", "mix sheet"), P("Bars", "loop sheet"), P("Share", "share sheet"),
  ])}
  <h3>Changes made</h3>${compare([
    P("Part chosen from the list", "part from the list"), P("Part marked on the music", "part marked"),
    P("Tempo changed", "tempo changed"), P("Mix changed", "mix changed"), P("Bars set", "bars set"),
    ["Turned to landscape view", is("landscape view"), "2026-11-29", "Counted each time a phone is turned sideways with a score open, so not a share of scores played"],
  ])}
  <p class="note">Each sheet and change counts once per opening of a score, however often it's done; scores played counts the first play of each opening. A sheet can be opened without changing anything, and a score opened without being played, so a share can pass 100%. From v476 (11 Dec). For the first days some devices are still on an older version, which is played but doesn't count these, so the shares start low.</p>`;

  // A device's first day, step by step, by kind of device.
  const STEPS = ["scan music", "camera opened", "photo taken", "images picker opened", "images or PDF chosen", "open PDF", "PDF chosen", "open MusicXML", "MusicXML chosen", "read music", "shared link opened", "shared score added", "shared score played"];
  const firstDays = new Map(); // platform -> step -> count
  for (const h of raw) {
    const m = /^(app: )?first-day \(([^)]+)\): (.+)$/.exec(h.path);
    if (!m || !total(h)) continue;
    const k = platform(m[2], m[1]);
    const steps = firstDays.get(k) || firstDays.set(k, {}).get(k);
    steps[m[3]] = (steps[m[3]] || 0) + total(h);
  }
  const stepsOf = (k) => Object.values(firstDays.get(k)).reduce((a, b) => a + b, 0);
  const kinds = [...firstDays.keys()].sort((a, b) => stepsOf(b) - stepsOf(a));
  const funnel = kinds.length
    ? `<table><thead><tr><th>Step</th><th class="n">All</th>${kinds.map((k) => `<th class="n">${esc(k)}</th>`).join("")}</tr></thead><tbody>${STEPS
        .map((s) => [s, kinds.map((k) => firstDays.get(k)[s] || 0)])
        .filter(([, ns]) => ns.some(Boolean))
        .map(([s, ns]) => `<tr><td>${esc(s)}</td><td class="n"><b>${ns.reduce((a, b) => a + b, 0)}</b></td>${ns.map((n) => `<td class="n">${n || ""}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>
  <p class="note">Each step counts once on a device's first day, before it has read a score. New devices in the period: ${sum(is("use: day 1"))} (not split by kind). The shared steps start on 1 Dec.</p>`
    : "<p>No first-day steps in the period.</p>";

  // The site's other pages (guides, FAQ, help): are the search pages being found?
  const pages = hits.map((h) => [h.path, total(h)]).filter(([p, n]) => n && /^\/.+\.html$/.test(p)).sort((a, b) => b[1] - a[1]);
  const pageTable = pages.length
    ? `<table><tbody>${pages.map(([p, n]) => `<tr><td><a href="https://partsong.app${esc(p)}">${esc(p.slice(1))}</a></td><td class="n">${n}</td></tr>`).join("")}</tbody></table>`
    : "<p>No visits to other pages.</p>";

  // The "stay on this screen" pop-up (v382): why it showed.
  const stayOpen = tiles(["back", "restarted", "gave up"].map((why) => [
    { back: "Came back mid-read", restarted: "Read restarted after being away", "gave up": "Read given up after being away" }[why],
    sum((p) => /^stay-open \(/.test(p) && p.endsWith("): " + why)),
  ]));

  // Everything, most first.
  const all = raw.map((h) => [h.path, total(h)]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  const everything = `<details><summary>Every count (${all.length})</summary><table><tbody>${all
    .map(([p, n]) => `<tr><td class="n">${n}</td><td>${esc(p)}</td></tr>`)
    .join("")}</tbody></table></details>`;

  const log = problems.length
    ? `<table><thead><tr><th>When (UTC)</th><th>What</th><th>Device</th><th>Where</th><th>Message</th><th>Visit</th></tr></thead><tbody>${problems
        .map((p) => `<tr><td class="nw">${new Date(p.at).toISOString().slice(5, 16).replace("T", " ")}</td><td>${esc(p.kind)}</td><td class="nw">${esc(p.device)} ${esc(p.version)}</td><td>${esc(p.stage)}</td><td class="msg">${esc(p.message)}</td><td class="mono">${esc(String(p.visit).slice(0, 13))}</td></tr>`)
        .join("")}</tbody></table>`
    : "<p>Nothing in the last 2 days.</p>";

  // Problems: what singers reported (this period), and the log's last 2 days by kind and device.
  const sent = reports.filter((r) => dayList.includes(r.day));
  const reportTable = sent.length
    ? `<table><thead><tr><th>When (UTC)</th><th>On</th><th>What they wrote</th><th>Score</th><th>Reply</th></tr></thead><tbody>${sent
        .map((r) => `<tr><td class="nw">${new Date(r.at).toISOString().slice(5, 16).replace("T", " ")}</td><td class="nw">${esc(r.device)} ${esc(r.version)}</td><td class="msg">${esc(String(r.said || "").slice(0, 400)) || "<i>nothing written</i>"}</td><td>${r.score ? "sent" : ""}</td><td>${r.reply ? "wanted" : ""}</td></tr>`)
        .join("")}</tbody></table><p class="note">In full, with the score's link and the address: scripts/problem-log.sh reports</p>`
    : "<p>No reports in the period.</p>";
  const KINDS = [...new Set(problems.map((p) => p.kind))].sort();
  const logBy = new Map();
  for (const p of problems) {
    const row = logBy.get(p.device) || logBy.set(p.device, {}).get(p.device);
    row[p.kind] = (row[p.kind] || 0) + 1;
  }
  const logSummary = problems.length
    ? `<table><thead><tr><th>Device</th><th class="n">All</th>${KINDS.map((k) => `<th class="n">${esc(k)}</th>`).join("")}</tr></thead><tbody>${[...logBy]
        .map(([d, row]) => [d, row, Object.values(row).reduce((a, b) => a + b, 0)])
        .sort((a, b) => b[2] - a[2])
        .map(([d, row, n]) => `<tr><td>${esc(d)}</td><td class="n"><b>${n}</b></td>${KINDS.map((k) => `<td class="n">${row[k] || ""}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`
    : "<p>Nothing in the last 2 days.</p>";

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Partsong stats</title><style>
:root{--bg:#f6f6f3;--surface:#fff;--text:#16181f;--muted:#6b6d75;--border:#e2e2dc;--accent:#2b2870;--bar:#c9c7ef;--bad:#c0392b;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#12141c;--surface:#1c1f2b;--text:#ece8df;--muted:#9d99a6;--border:#30344a;--accent:#b3b0ff;--bar:#3a3870;--bad:#ff7b6b}}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1000px;margin:0 auto;padding:16px}
h1{font-size:20px;margin:4px 0 2px;color:var(--accent)}h2{font-size:16px;margin:28px 0 8px}h3{font-size:14px;margin:16px 0 8px}h3 .u,.tile .u{color:var(--muted);font-weight:400;font-size:13px}
.sub,.note{color:var(--muted);font-size:13px}.failed{color:var(--bad);border:1px solid var(--bad);border-radius:8px;padding:8px 12px}nav a{margin-right:12px;color:var(--accent)}nav a.on{font-weight:700;text-decoration:none}
section{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px;overflow-x:auto}
table{border-collapse:collapse;width:100%}th,td{padding:5px 8px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
th{font-size:12px;color:var(--muted);font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}.nw{white-space:nowrap}
th .u{font-weight:400}tfoot th{color:var(--text)}tfoot th,tfoot td{border-top:2px solid var(--border)}tfoot td b{font-weight:700}
.daily th:first-child,.daily td:first-child{position:sticky;left:0;background:var(--surface);z-index:1}
.bar{min-width:70px;background:linear-gradient(to left,var(--bar) var(--w),transparent var(--w)) no-repeat right 4px center/calc(100% - 8px) 60%}.bar b{font-weight:600}
.bad{color:var(--bad);font-weight:600}.msg{min-width:200px;max-width:340px;overflow-wrap:anywhere}.mono{font-family:ui-monospace,monospace;font-size:12px;color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.tile{border:1px solid var(--border);border-radius:8px;padding:10px}
.tile .v{font-size:24px;font-weight:700}.tile .l{color:var(--muted);font-size:13px}.tile .was{color:var(--muted);font-size:12px;margin-top:4px;font-variant-numeric:tabular-nums}summary{cursor:pointer;color:var(--accent);margin-top:8px}
</style></head><body><main>
<h1>Partsong stats</h1><div class="sub">${esc(dayList[0])} to ${esc(dayList.at(-1))} (UTC) · GoatCounter, refreshed every ${CACHE_SECS / 60} minutes · reports and the problem log live · the site and the apps together</div>${goatFailed ? `<p class="failed">GoatCounter's counts couldn't be fetched, so the numbers from them are missing. ${esc(goatFailed)}</p>` : ""}
<nav>${[7, 14, 28].map((n) => `<a href="?days=${n}" class="${n === days ? "on" : ""}">${n} days</a>`).join("")}</nav>
<h2>How it's going</h2><section>${headline}</section>
<h2>Day by day</h2><section>${daily}</section>
<h2>Does reading work?</h2><section>${reading}<h3>By singer</h3>${singers}</section>
<h2>Do people come back?</h2><section>${regular}</section>
<h2>Does it spread?</h2><section>${sharing}</section>
<h2>A device's first day</h2><section>${funnel}</section>
<h2>Problems</h2><section><h3>Reports from singers</h3>${reportTable}<h3>Problem log, last 2 days</h3>${logSummary}</section>
<h2>More</h2>
<section><details><summary>Practice screen</summary>${practice}</details>
<details><summary>Pages visited</summary>${pageTable}<p class="note">Visits to the site's guides and other pages (not the app). The search pages were submitted on 2 Dec.</p></details>
<details><summary>Stay-on-screen pop-up</summary>${stayOpen}<p class="note">Shown on a phone or tablet when the singer comes back while a read is under way, or on any device after a read restarted or was given up because Partsong was in the background.</p></details>
<details><summary>Problem log, record by record (${problems.length})</summary>${log}<p class="note">In full: scripts/problem-log.sh visit &lt;visit&gt;</p></details>
${everything}</section>
</main></body></html>`;
}
