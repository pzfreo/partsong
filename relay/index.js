// Partsong share relay. PUT /s/<id> stores an encrypted score (AES-GCM, done
// on the phone; the key travels only in the link's #fragment, so this never
// sees it); GET /s/<id> returns it. Ids are random 128-bit values chosen by the
// app; an existing id is never overwritten.
//
// POST /log takes a problem record from the app (an error, a failed or
// interrupted read: see report() in app.js) and keeps it in the LOG database
// (D1, schema.sql) for 90 days. Never a score, its name or a page: what
// happened, where in the code, on what device, and the music reader's last
// messages. Read them with scripts/problem-log.sh.
//
// POST /report takes a problem report a singer wrote (Report a problem in the
// app): what they said, the technical details the app shows them, an email
// address if they gave one for a reply, and, if they included the score, its
// share link with its key (so we can open that one copy). Kept in the same
// database for a year. Read them with scripts/problem-log.sh reports.
// Each is also sent to Paul on Telegram (what they said, the link, the
// address, the technical details, and the score's PDF, opened from the link:
// reportedPdf), if the bot's token and his chat are set as secrets:
//   npx wrangler secret put TELEGRAM_TOKEN    (from @BotFather)
//   npx wrangler secret put TELEGRAM_CHAT     (the chat's id)
//
// POST /remove deletes a shared score's stored copy, for one that was reported:
// { id, code }, where code is the team's code that the app keeps on the devices
// reports are looked at on (app.js, reportsSwitch). Only its SHA-256 is here
// (REPORTS_HASH, the same as the app's). scripts/remove-share.sh does the same
// from a computer with the wrangler login.

const MAX_BYTES = 40e6; // a long score with many photos is ~10 MB
const MAGIC = "PSR1"; // what the app puts before its ciphertext
const ID = /^[A-Za-z0-9_-]{22}$/;
const LOG_MAX_BYTES = 16e3; // one record
const LOG_MAX_A_DAY = 5000; // far more than real use: a stuck or hostile sender stops here
const LOG_KEEP_DAYS = 90;
const LOG_KINDS = ["error", "read-failed", "read-restarted", "read-gave-up", "read-out-of-memory", "no-music"];
const text = (v, max) => (v == null ? null : String(v).slice(0, max));
// The facts as JSON, whole or not at all (cut short, it wouldn't parse).
const detail = (d) => {
  const json = JSON.stringify(d ?? {});
  return json.length <= 4000 ? json : '{"dropped":"too long"}';
};

async function keepLog(request, env) {
  if (Number(request.headers.get("Content-Length")) > LOG_MAX_BYTES) return 413; // before it's read
  const body = await request.text();
  if (new TextEncoder().encode(body).length > LOG_MAX_BYTES) return 413;
  let r;
  try {
    r = JSON.parse(body);
  } catch {
    return 400;
  }
  if (!r || !LOG_KINDS.includes(r.kind)) return 400;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const { n } = await env.LOG.prepare("SELECT COUNT(*) AS n FROM log WHERE day = ?").bind(day).first();
  if (n >= LOG_MAX_A_DAY) return 429;
  await env.LOG.prepare("INSERT INTO log (at, day, visit, kind, version, device, browser, stage, message, place, detail, reader) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(now, day, text(r.visit, 40), r.kind, text(r.version, 20), text(r.device, 20), text(r.browser, 300), text(r.stage, 120), text(r.message, 2000), text(r.place, 2000), detail(r.detail), text(r.reader, 8000))
    .run();
  // Old records go as new ones arrive (now and then: no schedule to keep).
  if (Math.random() < 0.02) await env.LOG.prepare("DELETE FROM log WHERE at < ?").bind(now - LOG_KEEP_DAYS * 864e5).run();
  return 201;
}

const REPORT_MAX_BYTES = 16e3;
const REPORT_MAX_A_DAY = 300;
const REPORT_KEEP_DAYS = 365;
// Plain text (no parse mode: nothing a singer writes is read as formatting).
// The score a report's link points to, as the .partsong.pdf the app sealed
// (share.js, sealed): the report brings the key, so this one copy can be opened.
async function reportedPdf(env, link) {
  const [, id, key64] = /#s=([\w-]{22})\.([\w-]{43})$/.exec(typeof link === "string" ? link : "") ?? [];
  if (!id) return null;
  const obj = await env.SHARES.get(id);
  if (!obj || !obj.size) return null;
  const data = new Uint8Array(await obj.arrayBuffer());
  if (new TextDecoder().decode(data.subarray(0, 4)) !== MAGIC) return null;
  const raw = Uint8Array.from(atob(key64.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const pdf = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.subarray(4, 16) }, key, data.subarray(16)));
  return new TextDecoder().decode(pdf.subarray(0, 5)) === "%PDF-" ? pdf : null; // (not a list of scores)
}

async function notify(env, r) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT) return;
  const api = (method, body) =>
    fetch(`${env.TELEGRAM_API ?? "https://api.telegram.org"}/bot${env.TELEGRAM_TOKEN}/${method}`, { method: "POST", ...body })
      .then((res) => res.json())
      .catch((e) => ({ ok: false, description: e.message }))
      .then((got) => {
        if (!got?.ok) console.error(`Telegram ${method}: ${got?.description ?? "no answer"}`); // (Workers Logs; never the address, which has the token)
        return got?.ok ? got : null;
      });
  const send = (message) =>
    api("sendMessage", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT, disable_web_page_preview: true, ...message }) });
  const head = `Partsong report · ${text(r.device, 20) ?? "?"} ${text(r.version, 20) ?? ""}`;
  const said = text(r.said, 3000) || "(nothing written)";
  const where = [...(r.link ? ["", `Score: ${text(r.link, 200)}`] : []), ...(r.contact ? ["", `Reply to: ${text(r.contact, 200)}`] : [])];
  const details = text(r.details, 6000) || "";
  // With a score: a button that opens it in Partsong, where a device that
  // has the team's code can look at it and remove the shared copy.
  const button = typeof r.link === "string" && /^https:\/\/partsong\.app\/#s=[\w-]{22}\.[\w-]{43}$/.test(r.link) ? { inline_keyboard: [[{ text: "Open it (to look, or remove)", url: r.link }]] } : null;
  // As few messages as Telegram allows. With a score: its PDF (as the app made
  // it; a bot can send 50 MB, a shared copy is at most 40) with the report as
  // its caption, then the details as a reply (a caption holds 1,024
  // characters, the details up to 5,000). Without: one message.
  const pdf = await reportedPdf(env, r.link).catch((e) => (console.error(`Report's score: ${e.message}`), null));
  let to = null;
  let rest = [head, "", said, ...where, ...(details ? ["", "———", details] : [])].join("\n");
  if (pdf) {
    const full = [head, "", said, ...where].join("\n");
    const short = full.length <= 1024;
    const doc = (markup) => {
      const form = new FormData();
      form.append("chat_id", env.TELEGRAM_CHAT);
      form.append("document", new Blob([pdf], { type: "application/pdf" }), "reported.partsong.pdf");
      form.append("caption", short ? full : [head, ...where, "", "(What they wrote is in the reply.)"].join("\n"));
      if (markup) form.append("reply_markup", JSON.stringify(markup));
      return api("sendDocument", { body: form });
    };
    // (Refused with the button, it goes again without: the link is in the text.)
    to = ((button && (await doc(button))) || (await doc(null)))?.result?.message_id;
    if (to) rest = [...(short ? [] : [said, ""]), details].join("\n").trim();
  }
  // (A message holds 4,096 characters: a long one goes in pieces.)
  for (let i = 0; rest && i < rest.length; i += 4000) {
    const message = { text: rest.slice(i, i + 4000), ...(to ? { reply_parameters: { message_id: to } } : {}) };
    const sent = (!to && button && (await send({ ...message, reply_markup: button }))) || (await send(message));
    to ??= sent?.result?.message_id;
  }
}
async function keepReport(request, env, ctx) {
  if (Number(request.headers.get("Content-Length")) > REPORT_MAX_BYTES) return 413;
  const body = await request.text();
  if (new TextEncoder().encode(body).length > REPORT_MAX_BYTES) return 413;
  let r;
  try {
    r = JSON.parse(body);
  } catch {
    return 400;
  }
  // Something to go on: words, a score to look at, or an address to ask at.
  if (!r || !(text(r.said, 1) || text(r.link, 1) || text(r.contact, 1))) return 400;
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const { n } = await env.LOG.prepare("SELECT COUNT(*) AS n FROM report WHERE day = ?").bind(day).first();
  if (n >= REPORT_MAX_A_DAY) return 429;
  await env.LOG.prepare("INSERT INTO report (at, day, visit, version, device, said, link, contact, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(now, day, text(r.visit, 40), text(r.version, 20), text(r.device, 20), text(r.said, 4000), text(r.link, 200), text(r.contact, 200), text(r.details, 6000))
    .run();
  ctx.waitUntil(notify(env, r)); // (the report is kept whether or not this gets through)
  if (Math.random() < 0.02) await env.LOG.prepare("DELETE FROM report WHERE at < ?").bind(now - REPORT_KEEP_DAYS * 864e5).run();
  return 201;
}

const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function removeShare(request, env) {
  if (Number(request.headers.get("Content-Length")) > 1000) return 413;
  const body = await request.text();
  if (body.length > 1000) return 413;
  let r;
  try {
    r = JSON.parse(body);
  } catch {
    return 400;
  }
  if (!r || typeof r.id !== "string" || !ID.test(r.id) || typeof r.code !== "string" || r.code.length > 200) return 400;
  if (!env.REPORTS_HASH || (await sha256(r.code)) !== env.REPORTS_HASH) return 403;
  const had = await env.SHARES.head(r.id);
  if (!had || !had.size) return 410; // (gone already; not 404, which a relay without this would answer)
  // An empty object in its place, not a deletion: the name stays taken, so
  // whoever kept the encrypted copy can't put it back (PUT answers 409), and
  // GET answers 404 as for one that was never there. It goes with the
  // bucket's 60-day rule, as the copy would have.
  await env.SHARES.put(r.id, new Uint8Array(0));
  return 200;
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ORIGINS.split(",").map((o) => o.trim());
    const cors = {
      "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
      "Access-Control-Allow-Methods": "GET, PUT, POST",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const reply = (body, status = 200, headers = {}) => new Response(body, { status, headers: { ...cors, ...headers } });
    if (request.method === "OPTIONS") return reply(null, 204);

    const [, kind, id] = new URL(request.url).pathname.split("/");
    if (kind === "log" && !id) {
      if (request.method !== "POST") return reply("Method not allowed", 405);
      if (!allowed.includes(origin)) return reply("Forbidden", 403);
      return reply(null, await keepLog(request, env));
    }
    if (kind === "report" && !id) {
      if (request.method !== "POST") return reply("Method not allowed", 405);
      if (!allowed.includes(origin)) return reply("Forbidden", 403);
      return reply(null, await keepReport(request, env, ctx));
    }
    if (kind === "remove" && !id) {
      if (request.method !== "POST") return reply("Method not allowed", 405);
      if (!allowed.includes(origin)) return reply("Forbidden", 403);
      return reply(null, await removeShare(request, env));
    }
    if (kind !== "s" || !ID.test(id || "")) return reply("Not found", 404);

    if (request.method === "GET") {
      const obj = await env.SHARES.get(id);
      if (!obj || !obj.size) return reply("Not found", 404); // (never there, or removed: removeShare)
      return reply(obj.body, 200, { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=86400" });
    }
    if (request.method === "PUT") {
      if (!allowed.includes(origin)) return reply("Forbidden", 403);
      const size = Number(request.headers.get("Content-Length"));
      if (!size || size > MAX_BYTES) return reply("Too large", 413);
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_BYTES || new TextDecoder().decode(body.slice(0, 4)) !== MAGIC) return reply("Bad request", 400);
      if (await env.SHARES.head(id)) return reply("Exists", 409);
      await env.SHARES.put(id, body);
      return reply(null, 201);
    }
    return reply("Method not allowed", 405);
  },
};
