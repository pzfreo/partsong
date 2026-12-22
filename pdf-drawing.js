// A program-made PDF's drawing, page by page: its staves, systems, music
// glyphs and upright lines, read from the PDF's vectors by copyist
// (github.com/fermata-music/copyist, MIT/Apache-2.0; omr/partsong_pdf.wasm,
// built from pdf-rs/). The reader takes a page's staves from it instead of
// finding them with segnet: seconds less a page on a phone, and every staff
// found (segnet missed 2 of Mysteries' 12 a page). A page with no staves
// drawn as lines (a scan, a photo, some engravers) gets null: segnet reads it.

let module = null;
// Program-made PDFs are a few MB at most (the corpus: 55 to 265 KB).
const MAX_BYTES = 30e6;

// Each page's drawing packed for the reader (omr-rs/src/drawn.rs,
// Drawing::parse), or null. Never throws: without it pages are read as before.
export async function pdfDrawings(bytes) {
  try {
    module ??= WebAssembly.compileStreaming(fetch("omr/partsong_pdf.wasm"));
    const rs = (await WebAssembly.instantiate(await module, {})).exports;
    const p = rs.alloc(bytes.byteLength);
    new Uint8Array(rs.memory.buffer, p, bytes.byteLength).set(new Uint8Array(bytes));
    const ok = rs.layout(p, bytes.byteLength) === 0;
    const text = new TextDecoder().decode(new Uint8Array(rs.memory.buffer, rs.msg_ptr(), rs.msg_len()));
    if (!ok) return [];
    return JSON.parse(text).map(pack);
  } catch {
    module = null; // tried again with the next PDF
    return [];
  }
}

const KINDS = { head: 1, rest: 2, clef: 3, accidental: 4 };

// [width, staves, glyphs, vlines], then per stave its 5 lines, left, right and
// system; per glyph kind, code, x0, x1, y, size; per upright line x, y0, y1, w.
function pack(page) {
  if (!page.staves.length) return null;
  // copyist names each system's staves by their top lines
  const systemOf = (s) => {
    const k = page.systems.findIndex((tops) => tops.some((t) => Math.abs(t - s.lines[0]) < 0.5));
    return k < 0 ? page.systems.length + page.staves.indexOf(s) : k; // not in one: a system of its own
  };
  // A bracket drawn as a filled shape (Finale) counts as an upright line, as a thick one.
  const vlines = [...page.vlines, ...page.beams.filter(([x0, y0, x1, y1]) => x1 - x0 < 6 && y1 - y0 > 20).map(([x0, y0, x1, y1]) => [(x0 + x1) / 2, y0, y1, x1 - x0])];
  const out = [page.width, page.staves.length, page.glyphs.length, vlines.length];
  for (const s of page.staves) out.push(...s.lines, s.left, s.right, systemOf(s));
  for (const g of page.glyphs) out.push(KINDS[g.kind] ?? 0, g.code, g.x0, g.x1, g.y, g.size);
  for (const v of vlines) out.push(...v);
  return Float64Array.from(out);
}

// ---------- copyist's own reading ----------
// For a PDF copyist reads through (every bar, none left unread), its reading
// is used as it is: the same notes and lengths as Partsong's own reader on
// the corpus PDFs (Dec 2026), in a fraction of a second instead of minutes on
// a phone, and with no models to download. Where it leaves a few bars unread,
// only the pages they're on go to the reader (unreadPages). Everything else
// goes to the reader.

// The PDF's drawing (as pdfDrawings) and, when copyist reads it through, its
// reading (for pageXml once the pages' pictures are made), and why not when
// it doesn't (for the usage counts). Never throws.
export async function pdfReading(bytes) {
  const program = pdfProgram(bytes);
  // (A PDF this big is a scan's pictures: copyist would only hold it in
  // memory twice more, where a phone has none to spare.)
  if (bytes.byteLength > MAX_BYTES) return { drawings: [], read: null, why: "too big", program };
  const drawings = await pdfDrawings(bytes);
  let read = null;
  // no page drawn with staves (a scan): nothing for copyist to read
  if (!drawings.some(Boolean)) return { drawings, read, why: "no staves drawn", program };
  let why = "";
  try {
    const rs = (await WebAssembly.instantiate(await module, {})).exports;
    const p = rs.alloc(bytes.byteLength);
    new Uint8Array(rs.memory.buffer, p, bytes.byteLength).set(new Uint8Array(bytes));
    const ok = rs.read(p, bytes.byteLength) === 0;
    const text = new TextDecoder().decode(new Uint8Array(rs.memory.buffer, rs.msg_ptr(), rs.msg_len()));
    if (ok) read = JSON.parse(text);
    if (read && read.unread !== 0) why = `bars unread: ${group(read.unread / Math.max(1, read.bars.length + read.unread))}`;
    else if (!read) why = `copyist failed: ${refusal(text)}`;
    if (read && read.unread !== 0) {
      read.skip = unreadPages(read);
      if (!read.skip) read = null;
    }
  } catch (e) {
    read = null;
    why = `copyist failed: ${e instanceof WebAssembly.RuntimeError ? "stopped" : e instanceof RangeError ? "out of memory" : "error"}`;
  }
  return { drawings, read, why, program };
}

// The pages (from 0) with a bar copyist left unread, for the reader to read
// instead, or null when it should read them all: where more than an eighth of
// the staves' bars are unread (copyist's own limit for a reading to be used),
// where no page would be left, or where some line of music shows fewer staves
// than another (the two readers' parts are matched by their order on the page,
// which only holds with every staff there).
export function unreadPages(read) {
  const most = Math.max(0, ...read.bars.map((b) => b.staves.length));
  if (!read.bars.length || read.bars.some((b) => b.staves.length !== most)) return null;
  if (read.unread > (read.bars.length * most) / 8) return null;
  const pageOf = new Map(read.bars.map((b) => [b.bar, b.page]));
  const pages = new Set(read.unreadBars.map((b) => pageOf.get(b)));
  if (!pages.size || pages.has(undefined)) return null;
  return read.bars.some((b) => !pages.has(b.page)) ? pages : null;
}

// Why copyist refused a whole PDF, for the usage counts: one of a few fixed
// phrases, never its own message (which can quote the music and its words).
function refusal(text) {
  if (/does not compile/.test(text)) return "reading not valid";
  if (/no barline/i.test(text)) return "no barlines";
  if (/no staves/i.test(text)) return "no staves";
  if (/music font/i.test(text)) return "music font not known";
  if (/encrypt|password/i.test(text)) return "locked";
  return "other";
}

// The program that made a PDF, for the usage counts (which programs' PDFs
// copyist reads): from its Creator and Producer (and XMP CreatorTool), as one
// of a few names, never the text itself. "unknown" when they aren't there or
// are compressed out of sight.
const PROGRAMS = [
  ["MuseScore", /musescore/i], ["Sibelius", /sibelius/i], ["Finale", /finale/i], ["Dorico", /dorico/i],
  ["LilyPond", /lilypond/i], ["Noteflight", /noteflight/i], ["Flat", /flat\.io/i], ["Notion", /\bnotion\b/i],
  ["Encore", /\bencore\b/i], ["capella", /capella/i], ["NoteWorthy", /noteworthy/i], ["abc", /abcm2ps|abc2svg|abcjs/i],
  ["Verovio", /verovio/i], ["Partsong", /^partsong$/i],
  ["a scanning app", /mlkit|genius scan|camscanner|adobe scan|scanner|tiff2pdf|scanbot|microsoft lens|office lens/i],
  ["Word", /microsoft.*word|^word$/i], ["a browser", /skia|chrom|mozilla|webkit|safari/i],
  ["Mac print", /quartz/i], ["Qt only", /^qt /i], ["Ghostscript", /ghostscript/i],
];
export function pdfProgram(bytes) {
  try {
    const text = new TextDecoder("latin1").decode(bytes);
    const found = [];
    for (const m of text.matchAll(/\/(Creator|Producer)\s*(\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f\s]*>)|<xmp:CreatorTool>([^<]{0,200})</g)) found.push(m[3] ?? pdfString(m[2]));
    const names = found.map((s) => s.trim()).filter(Boolean);
    for (const [name, re] of PROGRAMS) if (names.some((s) => re.test(s))) return name;
    return names.length ? "other" : "unknown";
  } catch {
    return "unknown";
  }
}
// a PDF string, (literal) or <hex>, in PDFDocEncoding or UTF-16 (BOM FE FF)
function pdfString(s) {
  let b;
  if (s[0] === "<") b = (s.slice(1, -1).replace(/\s/g, "").match(/../g) ?? []).map((h) => parseInt(h, 16));
  else
    b = [...s.slice(1, -1).replace(/\\([0-7]{1,3}|[\s\S])/g, (_, e) => (/^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8) & 255) : ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" })[e] ?? (e === "\n" ? "" : e)))].map((c) => c.charCodeAt(0));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(new Uint8Array(b.slice(2)));
  return String.fromCharCode(...b);
}

// a share in broad groups, for a count
function group(f) {
  return f < 0.05 ? "under 5%" : f < 0.25 ? "5–25%" : f < 0.5 ? "25–50%" : "half or more";
}

// copyist's MusicXML split into its pages, each as Partsong's reader writes
// one: the clefs, key and time restated where a page starts, and each note's
// head (imgpos) and its staff's outline (staff-box) on the page's picture.
// widths: the pages' pictures' widths in pixels, as the reader would get them.
// A page with no music (a cover), or with a bar left unread (read.skip), is
// null. null when the reading and its
// places don't fit together.
export function pageXml(read, widths) {
  if (widths.length !== read.pages.length) return null;
  const doc = new DOMParser().parseFromString(read.musicxml, "application/xml");
  if (doc.querySelector("parsererror")) return null;
  const parts = [...doc.querySelectorAll("score-partwise > part")];
  const measures = parts.map((p) => [...p.children].filter((m) => m.tagName === "measure"));
  if (!parts.length || measures.some((ms) => ms.length !== read.bars.length)) return null;
  // copyist's staves (V, V2, P.1, P.2...) top to bottom are the parts' staves in order
  const names = read.bars.reduce((a, b) => (b.staves.length > a.length ? b.staves.map((s) => s[0]) : a), []);
  const stavesOf = parts.map((p) => Math.max(1, ...[...p.querySelectorAll("attributes > staves")].map((s) => Number(s.textContent))));
  if (names.length !== stavesOf.reduce((a, b) => a + b, 0)) return null;
  const nameOf = [];
  let k = 0;
  for (const n of stavesOf) nameOf.push(names.slice(k, (k += n)));
  const scale = (pg) => widths[pg] / read.pages[pg][0];
  // each system's span across its page
  const span = new Map();
  for (const b of read.bars) {
    const key = `${b.page}/${b.system}`;
    const s = span.get(key) ?? [Infinity, -Infinity];
    span.set(key, [Math.min(s[0], b.frame[0]), Math.max(s[1], b.frame[2])]);
  }
  // the heads read, per bar, staff and written pitch (letter and octave), left to right
  const marks = new Map();
  for (const m of read.marks) {
    if (m.length === "grace") continue;
    const key = `${m.bar}|${m.staff}|${m.pitch[0]}${m.pitch.match(/\d+$/)?.[0]}`;
    if (!marks.has(key)) marks.set(key, []);
    marks.get(key).push(m);
  }
  for (const l of marks.values()) l.sort((a, b) => a.at[0] - b.at[0]);
  const comment = (el, text) => el.appendChild(doc.createComment(` ${text} `));
  parts.forEach((part, pi) => {
    measures[pi].forEach((measure, i) => {
      const bar = read.bars[i];
      const k = scale(bar.page);
      const [sx0, sx1] = span.get(`${bar.page}/${bar.system}`);
      const notes = new Map(); // the bar's notes per staff and pitch, in time order
      let pos = 0;
      let last = 0;
      for (const el of measure.children) {
        if (el.tagName === "backup") pos -= Number(el.querySelector("duration").textContent);
        else if (el.tagName === "forward") pos += Number(el.querySelector("duration").textContent);
        if (el.tagName !== "note") continue;
        const chord = !!el.querySelector("chord");
        const start = chord ? last : pos;
        if (!chord && !el.querySelector("grace")) {
          last = pos;
          pos += Number(el.querySelector("duration")?.textContent ?? 0);
        }
        const staff = nameOf[pi][Number(el.querySelector("staff")?.textContent ?? 1) - 1];
        const lines = bar.staves.find((s) => s[0] === staff);
        if (lines) comment(el, `staff-box: ${Math.round(sx0 * k)}, ${Math.round(lines[1] * k)}, ${Math.round(sx1 * k)}, ${Math.round(lines[2] * k)}`);
        const pitch = el.querySelector("pitch");
        if (!pitch || el.querySelector("grace")) continue;
        const key = `${bar.bar}|${staff}|${pitch.querySelector("step").textContent.toLowerCase()}${pitch.querySelector("octave").textContent}`;
        if (!notes.has(key)) notes.set(key, []);
        notes.get(key).push({ el, start });
      }
      for (const [key, ns] of notes) {
        const ms = marks.get(key) ?? [];
        ns.sort((a, b) => a.start - b.start);
        ns.forEach((n, j) => {
          const m = ms[Math.min(j, ms.length - 1)];
          if (m) comment(n.el, `imgpos: ${Math.round(m.at[0] * k)}, ${Math.round(m.at[1] * k)}`);
        });
      }
    });
  });
  // each page its own score, the attributes in force restated where it starts
  const out = [];
  for (let pg = 0; pg < read.pages.length; pg++) {
    const on = read.bars.map((b, i) => (b.page === pg ? i : -1)).filter((i) => i >= 0);
    if (!on.length || read.skip?.has(pg)) {
      out.push(null);
      continue;
    }
    const page = doc.cloneNode(true);
    [...page.querySelectorAll("score-partwise > part")].forEach((part, pi) => {
      const ms = [...part.children].filter((m) => m.tagName === "measure");
      const state = attributesBefore(ms, on[0], page);
      ms.forEach((m, i) => {
        if (!on.includes(i)) m.remove();
      });
      if (on[0] > 0 && state) ms[on[0]].insertBefore(state, ms[on[0]].firstChild);
    });
    out.push(new XMLSerializer().serializeToString(page));
  }
  return out;
}

// The attributes in force at measure `at` (divisions, key, time, staves and
// each staff's clef), as one <attributes>.
function attributesBefore(ms, at, doc) {
  const last = {};
  const clefs = new Map();
  for (const m of ms.slice(0, at)) {
    for (const a of m.querySelectorAll(":scope > attributes")) {
      for (const tag of ["divisions", "key", "time", "staves"]) {
        const el = a.querySelector(`:scope > ${tag}`);
        if (el) last[tag] = el;
      }
      for (const c of a.querySelectorAll(":scope > clef")) clefs.set(c.getAttribute("number") ?? "1", c);
    }
  }
  if (!last.divisions) return null;
  const out = doc.createElement("attributes");
  for (const tag of ["divisions", "key", "time", "staves"]) if (last[tag]) out.appendChild(last[tag].cloneNode(true));
  for (const c of [...clefs.values()]) out.appendChild(c.cloneNode(true));
  return out;
}
