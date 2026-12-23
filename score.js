// Turns per-page MusicXML (from homr or any other source) into playable lines.
// Times are in quarter notes from the start of the piece.

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function num(el, tag, fallback = 0) {
  const v = el.querySelector(tag)?.textContent;
  return v == null ? fallback : Number(v);
}

// homr writes each note's position in the input photo as a comment.
function imagePosition(note) {
  for (const c of note.childNodes) {
    const m = c.nodeType === Node.COMMENT_NODE && /imgpos:\s*(-?\d+),\s*(-?\d+)/.exec(c.data);
    if (m) return { x: Number(m[1]), y: Number(m[2]) };
  }
  return null;
}

// The reader also records homr's own voice tag (omr-rs): upper/lower
// for the first (stem-up) voice on a staff, upper2/lower2 for the second.
// And the outline of the staff it was read from (omr-rs), so a staff
// can be marked even where it only has rests.
function staffBox(note) {
  for (const c of note.childNodes) {
    const m = c.nodeType === Node.COMMENT_NODE && /staff-box:\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)/.exec(c.data);
    if (m) return { x0: Number(m[1]), y0: Number(m[2]), x1: Number(m[3]), y1: Number(m[4]) };
  }
  return null;
}

function voiceTag(note) {
  for (const c of note.childNodes) {
    const m = c.nodeType === Node.COMMENT_NODE && /homr-voice:\s*(\w+)/.exec(c.data);
    if (m) return m[1];
  }
  return null;
}

// Staves the reader made of chord names, words and print showing through from
// the back of the page: hardly a note on them, and squeezed in against a real
// staff, where the page has no other two so close. One alone on its line of
// music plays as a bar that isn't there (a singer's report, 23 Dec: "a delay
// between bars 4 & 5"). (Of 14,176 staves in 1,090 readings only that score's
// two are taken for one. A tilted staff's outline is taller than the staff and
// overlaps the next one's: those are left alone.) Returns their outlines.
const outline = (b) => `${b.x0},${b.y0},${b.x1},${b.y1}`;
function inventedStaves(doc) {
  const staves = new Map();
  for (const note of doc.querySelectorAll("note")) {
    const b = staffBox(note);
    if (!b) continue;
    const s = staves.get(outline(b)) ?? { ...b, mid: (b.y0 + b.y1) / 2, notes: 0 };
    if (note.querySelector("pitch")) s.notes++;
    staves.set(outline(b), s);
  }
  const all = [...staves.values()];
  const beside = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > Math.min(a.x1 - a.x0, b.x1 - b.x0) / 2;
  // How far the nearest staff above or below is, middle to middle.
  const nearest = (a, among) => Math.min(...among.filter((b) => b !== a && beside(a, b)).map((b) => Math.abs(a.mid - b.mid)));
  return new Set(all.filter((a) => {
    const height = a.y1 - a.y0;
    const gap = nearest(a, all);
    if (a.notes > 2 || gap < height || gap > height * 1.5) return false;
    const others = all.filter((b) => b !== a);
    const usual = Math.min(...others.map((b) => nearest(b, others)));
    return Number.isFinite(usual) && gap < usual * 0.65;
  }).map(outline));
}

// A page's parts without the invented staves' notes (left out as it was
// parsed): a line of music only they were on goes, and so does a part with
// nothing else. The bars left keep their place in the page's MusicXML (at).
function dropEmptied(parts) {
  parts = parts.filter((p) => !p.invented || p.measures.some((m) => m.notes.some((n) => n.box || n.midi != null)));
  const lines = parts.map(({ measures }) => {
    let line = -1;
    return measures.map((m, i) => (i === 0 || m.newSystem ? ++line : line));
  });
  // (Only where every part has the same lines of music: else which bars go together isn't known.)
  if (new Set(lines.map((l) => l.at(-1))).size > 1) return parts;
  const gone = new Set(parts.flatMap((p, k) => lines[k].filter((_, i) => p.measures[i].invented)));
  parts.forEach((p, k) => p.measures.forEach((m, i) => m.notes.some((n) => n.box || n.midi != null) && gone.delete(lines[k][i])));
  if (gone.size) parts.forEach((p, k) => (p.measures = p.measures.map((m, i) => ({ ...m, at: i })).filter((_, i) => !gone.has(lines[k][i]))));
  return parts;
}

// restaff: false reads it as before the lower staff went back on staff 2, and
// invented: true with the staves the reader made up (for moving saved choices
// on; see migrateLayout in app.js).
export function parsePage(xmlText, { restaff = true, invented = false } = {}) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("Not valid MusicXML");
  const title = doc.querySelector("work-title, movement-title")?.textContent?.trim() || "";
  // A part's name, from an imported file ("Cantus", "Alto"); the reader names
  // every part "Voice" or "Piano", which says nothing.
  const partNames = new Map([...doc.querySelectorAll("score-part")].map((sp) => [sp.id, sp.querySelector("part-name")?.textContent.trim() ?? ""]));
  // copyist (a PDF read from its drawing, pdf-drawing.js) says which parts are
  // sung and which played: "voice" or "keyboard", used with the names it read
  // off the page (namedLines).
  const copyist = /^fermata/.test(doc.querySelector("encoding > software")?.textContent ?? "");
  const kinds = new Map(
    [...doc.querySelectorAll("score-part")].map((sp) => [sp.id, copyist ? /^(voice|keyboard)/.exec(sp.querySelector("instrument-sound")?.textContent ?? "")?.[1] ?? null : null]),
  );
  const madeUp = invented ? new Set() : inventedStaves(doc);
  let parts = [...doc.querySelectorAll("score-partwise > part")].map((part) => {
    const name = partNames.get(part.id);
    const kind = kinds.get(part.id);
    let divisions = 1;
    let staves = 1;
    let timeLength = 4;
    let clef = null; // the top staff's first clef sign (G, F, C; G8 with the little 8 a tenor's has)
    const clefNow = {}; // staff number -> its clef sign as the bars go by
    const measures = [...part.children].filter((m) => m.tagName === "measure").map((measure) => {
      const notes = [];
      let clefs = null; // each staff's clef sign as the bar starts ("GF")
      let pos = 0;
      let maxPos = 0;
      let lastStart = 0;
      let dropped = false; // had notes on an invented staff
      for (const el of measure.children) {
        if (el.tagName === "attributes") {
          divisions = num(el, "divisions", divisions);
          staves = Math.max(staves, num(el, "staves", staves));
          const c = el.querySelector('clef[number="1"], clef:not([number])');
          clef ??= c ? c.querySelector("sign")?.textContent + (num(c, "clef-octave-change") === -1 ? "8" : "") : null;
          for (const x of el.querySelectorAll("clef")) clefNow[x.getAttribute("number") ?? 1] = x.querySelector("sign")?.textContent;
          const time = el.querySelector("time");
          if (time) timeLength = (num(time, "beats", 4) * 4) / num(time, "beat-type", 4);
        } else if (el.tagName === "backup") {
          pos -= num(el, "duration") / divisions;
        } else if (el.tagName === "forward") {
          pos += num(el, "duration") / divisions;
        } else if (el.tagName === "note") {
          clefs ??= Object.values(clefNow).join("");
          if (el.querySelector("grace")) continue;
          const dur = num(el, "duration") / divisions;
          const chord = !!el.querySelector("chord");
          const start = chord ? lastStart : pos;
          if (!chord) {
            lastStart = pos;
            pos += dur;
          }
          const box = staffBox(el);
          if (box && madeUp.has(outline(box))) {
            dropped = true;
            continue;
          }
          const pitch = el.querySelector("pitch");
          notes.push({
            start,
            dur,
            staff: num(el, "staff", 1),
            voice: el.querySelector("voice")?.textContent || "1",
            midi: pitch
              ? 12 * (num(pitch, "octave") + 1) + STEPS[pitch.querySelector("step").textContent] + num(pitch, "alter")
              : null,
            step: pitch ? 7 * num(pitch, "octave") + "CDEFGAB".indexOf(pitch.querySelector("step").textContent) : null,
            tieStart: !!el.querySelector('tie[type="start"]'),
            tieStop: !!el.querySelector('tie[type="stop"]'),
            pos: imagePosition(el),
            tag: voiceTag(el),
            box,
          });
        }
        maxPos = Math.max(maxPos, pos);
      }
      // The reader marks the first bar of each new line of music.
      const newSystem = !!measure.querySelector('print[new-system="yes"]');
      return { notes, length: maxPos || timeLength, meter: timeLength, newSystem, clefs: clefs ?? Object.values(clefNow).join(""), ...repeatMarks(measure), ...(dropped && { invented: true }) };
    });
    // A pair of staves the reader took for a piano's (braced) can come out as
    // one staff, both clefs on it (homr keeps the lower staff only if it finds
    // its clef early on); each note still has the outline of the staff it was
    // read from. Where two outlines, one above the other, sound together in a
    // bar (a bar run on over a line break has them one after the other), the
    // lower one's notes go back on staff 2, in every bar, so each staff can
    // be marked on its own.
    let restaffed = false;
    if (staves === 1 && restaff) {
      const lowers = new Set();
      for (const m of measures) {
        const boxed = m.notes.filter((n) => n.box);
        const outlines = [...new Map(boxed.map((n) => [outline(n.box), n.box])).values()].sort((a, b) => a.y0 - b.y0);
        if (outlines.length !== 2 || outlines[0].y1 > outlines[1].y0) continue;
        const span = (b) => {
          const on = boxed.filter((n) => outline(n.box) === outline(b));
          return [Math.min(...on.map((n) => n.start)), Math.max(...on.map((n) => n.start + n.dur))];
        };
        const [a, b] = outlines.map(span);
        if (a[0] < b[1] - 1e-6 && b[0] < a[1] - 1e-6) lowers.add(outline(outlines[1]));
      }
      for (const m of measures) for (const n of m.notes) if (n.box && lowers.has(outline(n.box))) n.staff = 2;
      if (lowers.size) [staves, restaffed] = [2, true];
    }
    for (let staff = 1; staff <= staves; staff++) placeNoteheads(measures, staff);
    return { staves, measures, clef, restaffed, kind, name: name && !/^(Voice|Piano)$/.test(name) ? name : "", invented: measures.some((m) => m.invented) };
  });
  if (madeUp.size) parts = dropEmptied(parts);
  return { title, parts, copyist };
}

// How much of a page the reader read may be wrong: the share of its staves'
// bars that don't agree with the other staves', in how many there are or how
// long each is. (The ten test scores as simulated photos, as the app now adds
// them: of 77 careless pages 11 have DOUBTFUL or more, all 5 with under 80 in
// 100 notes right among them, and 3 with over 95; of 77 good ones 5 have, 3 of
// them with over 95. A staff with a bar too many counts in full: counted as
// one bar, 3 of the 5 are missed.)
export const DOUBTFUL = 0.1;
export function pageDoubt(xmlText) {
  const parts = parsePage(xmlText, { restaff: false }).parts.map((p) => p.measures);
  const usual = (values) => {
    const count = new Map();
    for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const bars = usual(parts.map((p) => p.length));
  if (!bars) return 0;
  const same = parts.filter((p) => p.length === bars);
  let off = (parts.length - same.length) * bars;
  for (let i = 0; i < bars; i++) {
    const lengths = same.filter((p) => p[i].notes.length).map((p) => Math.round(p[i].length * 24));
    const length = usual(lengths);
    off += lengths.filter((l) => l !== length).length;
  }
  return off / (parts.length * bars);
}

// Repeat signs and 1st/2nd-time endings on a bar's barlines. (homr puts a
// forward repeat on the right-hand barline of the bar it starts, so go by
// direction, not location.)
function repeatMarks(measure) {
  const marks = { repeatForward: false, repeatBackward: false, endingStart: [], endingStop: false };
  for (const b of measure.querySelectorAll(":scope > barline")) {
    const dir = b.querySelector("repeat")?.getAttribute("direction");
    if (dir === "forward") marks.repeatForward = true;
    if (dir === "backward") marks.repeatBackward = true;
    const ending = b.querySelector("ending");
    const type = ending?.getAttribute("type");
    if (type === "start") marks.endingStart = (ending.getAttribute("number") ?? "1").split(/[\s,]+/).filter(Boolean).map(Number);
    if (type === "stop" || type === "discontinue") marks.endingStop = true;
  }
  return marks;
}

// Keeps a dropped or merged bar's repeat marks: ends of sections go to the bar
// before it, starts to the bar after it.
function carryMarks(from, before, after) {
  if (before) {
    before.repeatBackward ||= from.repeatBackward;
    before.endingStop ||= from.endingStop;
  }
  const to = after ?? before;
  if (to) {
    to.repeatForward ||= from.repeatForward;
    if (from.endingStart.length && !to.endingStart.length) to.endingStart = from.endingStart;
  }
}

// homr's note positions come from where its model was looking, so they wander
// up or down the stem. Within one staff of one system, a notehead's height is a
// straight-line function of its pitch, so fit that line (allowing for a fixed
// lean per voice, as first-voice stems point up and second-voice ones down)
// and move each position onto its notehead. Photos are often tilted, so the
// staff may also slope across the page.
function placeNoteheads(measures, staff) {
  const groups = [];
  let lastX = -Infinity;
  for (const m of measures) {
    const notes = m.notes.filter((n) => n.staff === staff && n.pos && n.step != null);
    if (!notes.length) continue;
    const x0 = Math.min(...notes.map((n) => n.pos.x));
    if (x0 < lastX || !groups.length) groups.push([]); // back to the left: a new system
    groups.at(-1).push(...notes);
    lastX = Math.max(...notes.map((n) => n.pos.x));
  }
  for (const notes of groups) {
    const lean = (n) => (n.tag ? (n.tag.endsWith("2") ? 1 : -1) : 0);
    const steps = new Set(notes.map((n) => n.step));
    if (notes.length < 6 || steps.size < 3) continue;
    const both = new Set(notes.map(lean)).size > 1;
    const fit = leastSquares(notes.map((n) => [1, n.step, n.pos.x / 1000, ...(both ? [lean(n)] : [])]), notes.map((n) => n.pos.y));
    if (!fit || fit[1] >= 0) continue; // higher notes must sit higher up the page
    for (const n of notes) n.pos.y = Math.round(fit[0] + fit[1] * n.step + (fit[2] * n.pos.x) / 1000);
  }
}

function leastSquares(rows, ys) {
  const k = rows[0].length;
  const a = Array.from({ length: k }, (_, i) => [
    ...Array.from({ length: k }, (_, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)),
    rows.reduce((s, r, n) => s + r[i] * ys[n], 0),
  ]);
  for (let i = 0; i < k; i++) {
    const p = a.reduce((best, row, r) => (r >= i && Math.abs(row[i]) > Math.abs(a[best][i]) ? r : best), i);
    [a[i], a[p]] = [a[p], a[i]];
    if (Math.abs(a[i][i]) < 1e-9) return null;
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c <= k; c++) a[r][c] -= f * a[i][c];
    }
  }
  return a.map((row, i) => row[k] / row[i]);
}

// Splits one staff's notes in one bar into an upper and a lower line, by
// homr's voice tags when the score has them (first voice -> upper, second ->
// lower; a bar with only one voice is sung by both).
function splitStaff(notes) {
  if (notes.length && notes.every((n) => n.tag)) {
    const second = notes.filter((n) => n.tag.endsWith("2"));
    const first = notes.filter((n) => !n.tag.endsWith("2"));
    if (!second.length && !notes.some((n) => n.staffKey)) return { high: pickFromChords(first, true), low: pickFromChords(first, false) };
    // Where both voices share a stem, the reader often writes them as a chord
    // in one voice, even in a bar where the other voice has notes of its own
    // elsewhere: the chord's other end belongs to the other line, unless that
    // line is already sounding.
    // Only two-note chords (two voices on one stem, not a piano's block
    // chords), and only when the other voice has notes of its own in the bar
    // (not where it sits out, as in a split choir's empty staff).
    const shared = (from, other, pickHigh) =>
      !other.some((n) => n.midi != null)
        ? []
        : pickFromChords(from, pickHigh).filter((n) => {
            const chord = new Set(from.filter((m) => m.start === n.start && m.midi != null).map((m) => m.midi));
            return chord.size === 2 && !soundsAt(other, n.start);
          });
    return {
      high: sortByStart([...pickFromChords(first, true), ...shared(second, first, true)]),
      low: sortByStart([...pickFromChords(second, false), ...shared(first, second, false)]),
    };
  }
  return splitByPitch(notes);
}

const soundsAt = (notes, t) => notes.some((n) => n.start <= t + 1e-6 && t < n.start + n.dur - 1e-6);
const sortByStart = (notes) => notes.sort((a, b) => a.start - b.start);

// One onset group -> a single note: top for the upper line, bottom for lower.
function pickFromChords(notes, pickHigh) {
  const byStart = new Map();
  for (const n of notes) {
    if (n.midi == null) continue;
    const cur = byStart.get(n.start);
    if (!cur || (pickHigh ? n.midi > cur.midi : n.midi < cur.midi)) byStart.set(n.start, n);
  }
  return [...byStart.values()];
}

// Scores read before voice tags were kept: homr's MusicXML voice numbers
// aren't reliable within a bar, so assignment is by onset: of notes starting together, the top goes up and the bottom down; a
// note starting alone is compared with whatever is still sounding on the
// staff, else follows how its voice was assigned elsewhere in the bar, else
// it's sung by both (unison).
function splitByPitch(notes) {
  const pitched = notes.filter((n) => n.midi != null);
  const onsets = new Map();
  for (const n of pitched) {
    if (!onsets.has(n.start)) onsets.set(n.start, []);
    onsets.get(n.start).push(n);
  }
  const high = [];
  const low = [];
  const votes = new Map(); // voice -> +1 per high, -1 per low
  const vote = (n, d) => votes.set(n.voice, (votes.get(n.voice) ?? 0) + d);
  const deferred = [];
  for (const [start, group] of [...onsets].sort((a, b) => a[0] - b[0])) {
    group.sort((a, b) => b.midi - a.midi);
    const top = group[0];
    const bottom = group.at(-1);
    if (top.midi !== bottom.midi) {
      high.push(top);
      low.push(bottom);
      vote(top, 1);
      vote(bottom, -1);
      continue;
    }
    if (group.length > 1) {
      high.push(top);
      low.push(bottom);
      continue;
    }
    const sounding = pitched.filter((o) => o.start < start && o.start + o.dur > start + 1e-6);
    if (sounding.length) {
      const ref = Math.max(...sounding.map((o) => o.midi));
      (top.midi > ref ? high : low).push(top);
      vote(top, top.midi > ref ? 1 : -1);
    } else deferred.push(top);
  }
  for (const n of deferred) {
    const v = votes.get(n.voice) ?? 0;
    if (v >= 0) high.push(n);
    if (v <= 0) low.push(n);
  }
  return { high, low };
}

function mergeTies(notes) {
  notes.sort((a, b) => a.t - b.t);
  const out = [];
  for (const n of notes) {
    const prev = n.tieStop && out.findLast((p) => p.midi === n.midi && p.tieStart && Math.abs(p.t + p.dur - n.t) < 1e-6);
    if (prev) {
      prev.dur += n.dur;
      prev.tieStart = n.tieStart;
    } else out.push({ ...n });
  }
  return out;
}

const sameLine = (a, b) =>
  a.length === b.length && a.every((n, i) => n.t === b[i].t && n.midi === b[i].midi && n.dur === b[i].dur);

// Upper and lower lines of a staff that differ in only one bar (not the last)
// are one voice read with a stray chord: a real divide, like a soprano line
// splitting for the closing bars, runs over two bars or more.
function strayChordOnly(a, b, measures) {
  const key = (n) => `${n.t}|${n.midi}`;
  const inA = new Set(a.map(key));
  const inB = new Set(b.map(key));
  const bars = new Set(
    [...a.filter((n) => !inB.has(key(n))), ...b.filter((n) => !inA.has(key(n)))].map((n) =>
      measures.findIndex((m) => n.t >= m.start - 1e-6 && n.t < m.start + m.length - 1e-6),
    ),
  );
  return bars.size === 1 && !bars.has(measures.length - 1) && !bars.has(-1);
}

// A PDF read partly by copyist and partly by the reader (app.js, useReading):
// both have the same staves top to bottom, but the reader goes by the brackets,
// and can take two sopranos bracketed together for one part of two staves, as a
// piano is. Its pages' staves are grouped as copyist's are, where there are as
// many of them, so that parts match from page to page.
function regroupStaves(pages) {
  const like = pages.find((p) => p.copyist)?.parts;
  if (!like) return;
  const total = (parts) => parts.reduce((n, p) => n + p.staves, 0);
  for (const page of pages) {
    if (page.copyist || total(page.parts) !== total(like)) continue;
    if (page.parts.every((p, i) => p.staves === like[i]?.staves && !p.restaffed)) continue;
    const staves = page.parts.flatMap((part) => Array.from({ length: part.staves }, (_, k) => ({ part, staff: k + 1 })));
    page.parts = like.map(({ staves: n, clef }) => {
      const mine = staves.splice(0, n);
      const bars = Math.max(...mine.map((m) => m.part.measures.length));
      const measures = Array.from({ length: bars }, (_, i) => {
        const here = mine.map((m) => m.part.measures[i]);
        const notes = here.flatMap((m, k) => (m?.notes ?? []).filter((x) => x.staff === mine[k].staff).map((x) => ({ ...x, staff: k + 1 })));
        return { ...here.find(Boolean), notes, length: Math.max(...here.map((m) => m?.length ?? 0)) };
      });
      return { staves: n, measures, clef, restaffed: false, kind: null, name: "" };
    });
  }
}

// A choir written on two staves (SA, TB) may switch to four staves, one per
// voice, partway down a page; the reader then gives those staves as four new
// parts. Fold them back into the choir's empty bars, voice by voice, keeping
// each voice's own staff for marking.
function foldSplitChoir(page) {
  const choir = page.parts.filter((p) => p.staves === 2 && !p.restaffed);
  const voices = page.parts.filter((p) => p.staves === 1 || p.restaffed);
  if (choir.length !== 1 || voices.length !== 4) return;
  const sung = (part, i) => part.measures[i]?.notes.some((n) => n.midi != null);
  const bars = Math.max(...page.parts.map((p) => p.measures.length));
  const split = [...Array(bars).keys()].filter((i) => voices.some((v) => sung(v, i)));
  if (!split.length || split.some((i) => sung(choir[0], i)) || !voices.every((v) => split.some((i) => sung(v, i)))) return;
  const [part] = choir;
  for (const i of split) {
    const notes = voices.flatMap((v, k) =>
      (v.measures[i]?.notes ?? []).map((n) => ({
        ...n,
        // A tenor in a plain treble clef sounds an octave lower (see below).
        midi: k === 2 && v.clef === "G" && n.midi != null ? n.midi - 12 : n.midi,
        staff: k < 2 ? 1 : 2,
        tag: k % 2 ? "upper2" : "upper",
        staffKey: `split${k}`,
      })),
    );
    const length = Math.max(...voices.map((v) => v.measures[i]?.length ?? 0));
    part.measures[i] = { ...(voices.find((v) => v.measures[i])?.measures[i] ?? {}), ...part.measures[i], notes, length };
  }
  page.parts = page.parts.filter((p) => !voices.includes(p));
}

const barX0 = (m) => {
  const xs = m.notes.filter((n) => n.pos).map((n) => n.pos.x);
  return xs.length ? Math.min(...xs) : null;
};

// homr sometimes splits one bar in two for a single part, shifting that part
// against the others for the rest of the page. When parts disagree on bar
// count, a bar is merged into the previous one if it starts on the same row
// but clearly before the reference part's next bar. This is done system by
// system when every part marks the same number of systems on the page: a
// whole-page count can pick the wrong reference (Of A Rose p. 11: one part's
// extra bar in system 1 was copied into the empty bars of two parts that only
// sing in system 2, so 9 bars outvoted the true 8, and every bar from 80 on
// was shifted for the parts that were right).
function alignBars(page, legacy, fill) {
  const counts = page.parts.map((p) => p.measures.length);
  if (new Set(counts).size < 2) return;
  const systemsOf = (ms) => {
    const out = [];
    ms.forEach((m, i) => (i === 0 || m.newSystem ? out.push([m]) : out.at(-1).push(m)));
    return out;
  };
  const split = page.parts.map((p) => systemsOf(p.measures));
  const n = split[0].length;
  if (legacy || n < 2 || !split.every((s) => s.length === n)) return alignBarsWholePage(page);
  const tol = barTolerance(page.parts.map((p) => p.measures));
  const aligned = page.parts.map(() => []);
  for (let k = 0; k < n; k++) alignSegment(split.map((s) => s[k]), tol, fill).forEach((seg, j) => aligned[j].push(...seg));
  page.parts.forEach((p, j) => (p.measures = aligned[j]));
}

// Before systems were lined up one by one (scores saved then keep their marks
// by system and bar number: see buildScore's legacyAlign), and still where
// parts don't mark the same systems.
function alignBarsWholePage(page) {
  const counts = page.parts.map((p) => p.measures.length);
  if (new Set(counts).size < 2) return;
  const mode = counts.sort((a, b) => counts.filter((c) => c === b).length - counts.filter((c) => c === a).length)[0];
  const ref = page.parts.find((p) => p.measures.length === mode).measures.map(barX0);
  const xs = page.parts.flatMap((p) => p.measures.flatMap((m) => m.notes.filter((n) => n.pos).map((n) => n.pos.x)));
  const tol = (Math.max(...xs) - Math.min(...xs)) * 0.03;
  for (const part of page.parts) {
    // Empty bars (no notes or rests at all, e.g. around a repeat's endings)
    // are reading artefacts: drop those first.
    let extra = part.measures.length - mode;
    if (extra <= 0) continue;
    const ms = part.measures;
    part.measures = ms.filter((m, i) => {
      if (m.notes.length || extra <= 0) return true;
      extra--;
      carryMarks(m, ms.slice(0, i).findLast((x) => x.notes.length), ms.slice(i + 1).find((x) => x.notes.length));
      return false;
    });
    const out = [];
    for (const m of part.measures) {
      const prev = out.at(-1);
      const x0 = barX0(m);
      const nextRef = ref[out.length];
      const px0 = prev && barX0(prev);
      if (extra > 0 && prev && x0 != null && px0 != null && nextRef != null && x0 > px0 && x0 < nextRef - tol) {
        extra--;
        prev.notes.push(...m.notes.map((n) => ({ ...n, start: n.start + prev.length })));
        prev.length += m.length;
        carryMarks(m, prev, null);
      } else out.push({ ...m, notes: [...m.notes] });
    }
    part.measures = out;
  }
}

// 3% of the width the page's notes span.
function barTolerance(partsBars) {
  const xs = partsBars.flatMap((ms) => ms.flatMap((m) => m.notes.filter((n) => n.pos).map((n) => n.pos.x)));
  return xs.length ? (Math.max(...xs) - Math.min(...xs)) * 0.03 : 0;
}

// Bars of each part (same stretch of music), with extra bars removed: empty
// bars first, then bars merged into the previous one. The reference count is
// the commonest among parts with notes here (all parts, if none have).
// The bars are one system, so a bar past the reference's last one that
// starts after the previous bar is the end of that bar.
function alignSegment(partsBars, tol, fill = true) {
  const withNotes = partsBars.filter((ms) => ms.some((m) => m.notes.length));
  const pool = (withNotes.length ? withNotes : partsBars).map((ms) => ms.length);
  if (new Set(partsBars.map((ms) => ms.length)).size < 2) return partsBars;
  // A tie (as between two parts) goes to the count more parts have, empty
  // ones too (Apple tree: 5 bars, a ghost's 1 and an empty part's 5), then
  // to the count of bars with notes in them (an extra empty bar is an
  // artefact), then to the first part, as before.
  const often = (list, c) => list.filter((x) => x === c).length;
  const all = partsBars.map((ms) => ms.length);
  const filled = (withNotes.length ? withNotes : partsBars).map((ms) => ms.filter((m) => m.notes.length).length);
  const mode = fill
    ? [...pool].sort((a, b) => often(pool, b) - often(pool, a) || often(all, b) - often(all, a) || often(filled, b) - often(filled, a))[0]
    : [...pool].sort((a, b) => often(pool, b) - often(pool, a))[0];
  const refBars = (withNotes.length ? withNotes : partsBars).find((ms) => ms.length === mode);
  const ref = refBars.map(barX0);
  return partsBars.map((ms0) => {
    let extra = ms0.length - mode;
    // Too few bars: filled with empty bars, so the part's later systems stay
    // in step (they played a system early). Half the bars or fewer of a line
    // of four or more isn't the music misread but likely not music at all, so
    // rests instead, timed as the others: show-through from the back of the
    // page grouped into a system (Apple tree, 30 Nov) was read as one
    // whole-note bar where the line has a one-beat bar and four more, and
    // held the beat up. (A part a bar or so short keeps its notes: Of a Rose's
    // piano.) A section's end marks go to the end of the system, its start
    // marks stay at the start. (fill false: as before layout 5.)
    if (extra < 0 && fill) {
      const keep = mode >= 4 && ms0.length * 2 <= mode ? [] : ms0.map((m) => ({ ...m }));
      const blank = { at: undefined, repeatForward: false, repeatBackward: false, endingStart: [], endingStop: false, newSystem: false };
      const filler = refBars.slice(keep.length).map((r) => ({ ...ms0.at(-1), ...blank, notes: [], length: r.length }));
      if (!keep.length) Object.assign(filler[0], { newSystem: ms0[0].newSystem, repeatForward: ms0[0].repeatForward, endingStart: ms0[0].endingStart });
      const ends = keep.length ? [keep.at(-1)] : ms0;
      filler.at(-1).repeatBackward = ends.some((m) => m.repeatBackward);
      filler.at(-1).endingStop = ends.some((m) => m.endingStop);
      if (keep.length) Object.assign(keep.at(-1), { repeatBackward: false, endingStop: false });
      return [...keep, ...filler];
    }
    if (extra <= 0) return ms0;
    // Empty bars (no notes or rests at all, e.g. around a repeat's endings)
    // are reading artefacts: drop those first.
    const ms = ms0.filter((m, i) => {
      if (m.notes.length || extra <= 0) return true;
      extra--;
      const after = ms0.slice(i + 1).find((x) => x.notes.length) ?? ms0[i + 1];
      carryMarks(m, ms0.slice(0, i).findLast((x) => x.notes.length), after);
      if (m.newSystem && after) after.newSystem = true;
      return false;
    });
    const out = [];
    for (const m of ms) {
      const prev = out.at(-1);
      const x0 = barX0(m);
      const nextRef = ref[out.length];
      const px0 = prev && barX0(prev);
      if (extra > 0 && prev && x0 != null && px0 != null && x0 > px0 && (nextRef == null || x0 < nextRef - tol)) {
        extra--;
        prev.notes.push(...m.notes.map((n) => ({ ...n, start: n.start + prev.length })));
        prev.length += m.length;
        carryMarks(m, prev, null);
      } else out.push({ ...m, notes: [...m.notes] });
    }
    return out;
  });
}

// Which bars belong to a 1st/2nd-time ending (bar.ending = [1] etc.), and where
// each backward repeat goes back to (bar.repeatTo, an index): the last forward
// repeat since the previous backward repeat, else the bar after that (or the
// start). The reader can miss a forward repeat, so the app lets you change it.
function markRepeats(measures) {
  let ending = null;
  let sectionStart = 0;
  measures.forEach((m, i) => {
    if (m.endingStart.length) ending = m.endingStart;
    else if (m.repeatForward) ending = null;
    if (ending) m.ending = ending;
    if (m.repeatForward) sectionStart = i;
    if (m.repeatBackward) {
      m.repeatTo = sectionStart;
      sectionStart = i + 1;
    }
    // An ending ends at its bracket's end, and a first-time ending also at its
    // repeat sign: a missed bracket end used to put the rest of the song in
    // the first-time ending, so it was skipped after the repeat.
    if (m.endingStop || m.repeatBackward) ending = null;
  });
}

// The order bars are played in from bar index `from` to `to` (inclusive):
// each backward repeat inside the range is taken once (back to `repeatTo`, or
// `targets[index]` if set, but not before `from`), and on the second time
// through, bars of a 1st-time ending are skipped for the 2nd-time ones.
export function playOrder(measures, from, to, targets = {}) {
  const order = [];
  const taken = new Set();
  // Starting inside a 2nd-time ending plays it (as the second time through).
  const startEnding = measures[from]?.ending;
  let pass = startEnding && !startEnding.includes(1) ? startEnding[0] : 1;
  let jumpedAt = -1;
  let secondPlayed = false;
  let hadFirst = pass > 1;
  for (let i = from; i <= to && order.length < 10 * measures.length; ) {
    const m = measures[i];
    // After a repeat with a 1st-time ending, the second time through lasts
    // until the 2nd-time ending has been played (a bar read between the
    // endings mustn't end it, or the 2nd-time ending would be skipped), or a
    // new repeat or set of endings starts. Without one, it ends at the first
    // bar past the repeat sign.
    if (pass > 1 && i > jumpedAt && (m.repeatForward || m.endingStart?.includes(1) || (!m.ending && (secondPlayed || !hadFirst)))) pass = 1;
    if (m.ending && !m.ending.includes(pass)) {
      i++;
      continue;
    }
    order.push(i);
    if (pass > 1 && i > jumpedAt && m.ending) secondPlayed = true;
    if (m.repeatBackward && !taken.has(i)) {
      taken.add(i);
      pass = 2;
      jumpedAt = i;
      secondPlayed = false;
      hadFirst = !!m.ending;
      i = Math.min(i, Math.max(from, targets[i] ?? m.repeatTo ?? 0));
      continue;
    }
    i++;
  }
  return order;
}

// pages: array of parsePage() results, in page order. legacyAlign: bars lined
// up across parts page by page, as before layout 2 (LAYOUT in app.js).
// fillShort false: a part short of bars in a system isn't filled, as before
// layout 5.
export function buildScore(pages, { legacyAlign = false, numbers = true, fillShort = true } = {}) {
  pages.forEach((page) => alignBars(page, legacyAlign, fillShort));
  regroupStaves(pages);
  pages.forEach(foldSplitChoir);
  // Match parts across pages by staff layout: the k-th 2-staff part on each
  // page is the same part, etc. Pages may lack a part (e.g. a solo line).
  const partInfo = new Map();
  pages.forEach((page, p) => {
    const seen = {};
    page.parts.forEach((part, idx) => {
      // A part put back on two staves keeps matching as the one-staff part the
      // reader wrote (so singers' staves never join a piano part).
      const written = part.restaffed ? 1 : part.staves;
      const k = (seen[written] = (seen[written] ?? -1) + 1);
      part.key = `${written}#${k}`;
      const info = partInfo.get(part.key) ?? { key: part.key, staves: part.staves, order: [], clef: part.clef };
      info.staves = Math.max(info.staves, part.staves);
      info.restaffed ||= !!part.restaffed;
      info.name ||= part.name;
      info.kind ||= part.kind;
      info.little8 ||= part.clef === "G8";
      info.order.push(idx / Math.max(1, page.parts.length - 1));
      partInfo.set(part.key, info);
    });
  });

  // Global bar list: each bar is as long as its longest part on that page.
  const measures = [];
  const pageMeasureStart = [];
  let t = 0;
  pages.forEach((page, sheet) => {
    pageMeasureStart.push(measures.length);
    // Parts that mark where lines start on this page (a part padded with empty
    // bars until it first appears marks none there).
    const marking = page.parts.filter((p) => p.measures.some((m) => m.newSystem));
    const count = Math.max(0, ...page.parts.map((p) => p.measures.length));
    for (let i = 0; i < count; i++) {
      // Bars with no notes (a part that sits out a system) don't set the length.
      // A part read with too many or too long notes (often the piano) would
      // stretch the bar for everyone: when any part fills exactly its time
      // signature, that's the bar's length.
      const here = page.parts.map((p) => p.measures[i]).filter(Boolean);
      const sung = here.filter((m) => m.notes.length);
      const fitting = sung.find((m) => Math.abs(m.length - m.meter) < 1e-6);
      const length = fitting?.length || Math.max(0, ...sung.map((m) => m.length)) || Math.max(0, ...here.map((m) => m.length)) || 2;
      // sheet/sheetBar: which page's MusicXML, and which bar in it (for the As read view)
      const marks = page.parts.map((p) => p.measures[i]).filter(Boolean);
      measures.push({
        number: measures.length + 1, start: t, length, sheet, sheetBar: here.find((m) => m.at != null)?.at ?? i,
        repeatForward: marks.some((m) => m.repeatForward),
        repeatBackward: marks.some((m) => m.repeatBackward),
        endingStart: [...new Set(marks.flatMap((m) => m.endingStart))],
        endingStop: marks.some((m) => m.endingStop),
        // At least half the marking parts agree (one read with an extra bar
        // puts its mark late).
        newSystem: marking.filter((p) => p.measures[i]?.newSystem).length * 2 >= Math.max(1, marking.length),
      });
      t += length;
    }
  });
  markRepeats(measures);

  // Where each bar sits on its photo: a box around its notes, and the x of
  // each onset so a playhead can move through it.
  pages.forEach((page, p) => {
    for (const part of page.parts) {
      part.measures.forEach((m, i) => {
        const bar = measures[pageMeasureStart[p] + i];
        const sung = m.notes.some((n) => n.midi != null);
        for (const n of m.notes) {
          if (!n.pos) continue;
          const { x, y } = n.pos;
          bar.page = p;
          bar.box ??= { x0: x, y0: y, x1: x, y1: y };
          bar.box.x0 = Math.min(bar.box.x0, x);
          bar.box.y0 = Math.min(bar.box.y0, y);
          bar.box.x1 = Math.max(bar.box.x1, x);
          bar.box.y1 = Math.max(bar.box.y1, y);
          if (n.start >= bar.length - 1e-6) continue; // past the bar: misread (dropped from playback)
          // A staff that only rests here says little: a whole rest is in the
          // middle of its bar, and music showing through from the back of the
          // page reads as rests anywhere. They count if no staff has a note.
          if (sung && !bar.sung) [bar.sung, bar.onsetXs] = [true, null];
          if (!sung && bar.sung) continue;
          bar.onsetXs ??= new Map();
          bar.onsetXs.set(n.start, [...(bar.onsetXs.get(n.start) ?? []), x]);
        }
      });
    }
  });
  for (const bar of measures) {
    if (!bar.onsetXs) continue;
    // Where each onset is on the photo: the middle of its notes' positions (a
    // misread part can't drag it), keeping the longest run of onsets that
    // move rightwards, so the playhead never goes back within a bar.
    const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
    const onsets = [...bar.onsetXs].map(([start, xs]) => ({ t: bar.start + start, x: median(xs) })).sort((a, b) => a.t - b.t);
    const best = onsets.map(() => 1);
    const prev = onsets.map(() => -1);
    for (let i = 0; i < onsets.length; i++) {
      for (let j = 0; j < i; j++) {
        if (onsets[j].x < onsets[i].x && best[j] + 1 > best[i]) [best[i], prev[i]] = [best[j] + 1, j];
      }
    }
    const kept = [];
    for (let i = best.indexOf(Math.max(...best)); i >= 0; i = prev[i]) kept.unshift(onsets[i]);
    bar.onsets = kept;
    delete bar.onsetXs;
  }

  const orderedParts = [...partInfo.values()].sort(
    (a, b) => a.order.reduce((s, x) => s + x, 0) / a.order.length - b.order.reduce((s, x) => s + x, 0) / b.order.length,
  );

  // Each staff's outline in each bar (rests included), for marking.
  const staffBoxes = [];
  pages.forEach((page, p) => {
    for (const part of page.parts) {
      part.measures.forEach((m, i) => {
        const t = measures[pageMeasureStart[p] + i].start;
        const seen = new Map();
        for (const n of m.notes) {
          if (!n.box) continue;
          const key = n.staffKey ?? `${part.key}/${n.staff}`;
          const b = seen.get(key) ?? { page: p, t, staffKey: key, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
          b.x0 = Math.min(b.x0, n.box.x0);
          b.x1 = Math.max(b.x1, n.box.x1);
          b.y0 = Math.min(b.y0, n.box.y0);
          b.y1 = Math.max(b.y1, n.box.y1);
          seen.set(key, b);
        }
        staffBoxes.push(...seen.values());
      });
    }
  });

  const lines = [];
  const built = [];
  for (const info of orderedParts) {
    const partLines = [];
    for (let staff = 1; staff <= info.staves; staff++) {
      const high = [];
      const low = [];
      pages.forEach((page, p) => {
        const part = page.parts.find((x) => x.key === info.key);
        if (!part) return;
        part.measures.forEach((m, i) => {
          const offset = measures[pageMeasureStart[p] + i].start;
          // Notes a misread part puts past the end of the bar are dropped.
          const barLength = measures[pageMeasureStart[p] + i].length;
          const split = splitStaff(m.notes.filter((n) => n.staff === staff && n.start < barLength - 1e-6));
          const place = (n) => ({
            t: offset + n.start,
            dur: n.dur,
            midi: n.midi,
            tieStart: n.tieStart,
            tieStop: n.tieStop,
            pos: n.pos && { page: p, ...n.pos },
            staffKey: n.staffKey,
          });
          high.push(...split.high.map(place));
          low.push(...split.low.map(place));
        });
      });
      const h = mergeTies(high);
      const l = mergeTies(low);
      const twoVoices = l.length && !sameLine(h, l) && !strayChordOnly(h, l, measures);
      const staffKey = `${info.key}/${staff}`;
      if (h.length) partLines.push({ staff, staffKey, voice: twoVoices ? "upper" : "only", notes: h });
      if (twoVoices) partLines.push({ staff, staffKey, voice: "lower", notes: l });
    }
    built.push({ info, partLines });
  }
  // Parts copyist read with the names printed on them ("S. A.", "T. B.",
  // "Org."): each line named, the keyboard's as accompaniment. Not numbered
  // by staff after (which would call them Part 1, Part 2...).
  const printed = namedLines(built);
  if (printed) {
    printed.forEach((l, i) => (l.id = i));
    const systems = findSystems(measures, printed, staffBoxes);
    barAreas(systems);
    return { title: pages.find((p) => p.title)?.title || "", measures, lines: printed, systems, length: t, numbered: null, partsVary: false };
  }
  // Separate one-staff vocal parts with a two-staff part (a piano reduction or
  // accompaniment): name the voices, and mark the piano lines so they don't
  // double the voices by default.
  const singing = built.filter((b) => b.info.staves === 1 && b.partLines.length === 1);
  const piano = built.filter((b) => b.info.staves > 1 && !b.info.key.startsWith("1#"));
  const oneStaff = built.filter((b) => b.info.staves === 1).length;
  // The file's own names for the voices, if it gives each a different one.
  const own = singing.map((b) => b.info.name);
  const named = own.every(Boolean) && new Set(own).size === own.length;
  if (singing.length >= 2 && piano.length) {
    const names = named ? own : singing.length === 4 ? ["Soprano", "Alto", "Tenor", "Bass"] : singing.map((_, i) => `Voice ${i + 1}`);
    for (const b of built) {
      if (singing.includes(b)) {
        const line = { ...b.partLines[0], label: names[singing.indexOf(b)], fixedLabel: true };
        // A tenor part in a plain treble clef sounds an octave lower than
        // written. (With the clef's little 8 on any page, its notes come at
        // their sounding pitch; a file naming its own parts was written by
        // notation software, which keeps the 8.) Not where there's a fifth
        // one-staff part: the third voice may be a soprano (Schubert's Ständchen).
        if (!named && line.label === "Tenor" && b.info.clef === "G" && !b.info.little8 && oneStaff === 4) line.notes = line.notes.map((n) => ({ ...n, midi: n.midi - 12 }));
        lines.push(line);
      }
      else if (piano.includes(b)) {
        const plural = b.partLines.length > 1;
        lines.push(...b.partLines.map((l, i) => ({ ...l, label: plural ? `Piano ${i + 1}` : "Piano", fixedLabel: true, accompaniment: true })));
      } else lines.push(...labelLines(b.partLines, b.info, built.length));
    }
  } else if (singing.length >= 2 && singing.length === built.length) {
    // Only one-line parts (e.g. a melody, with harmony staves on some systems):
    // number them rather than call each one "Solo".
    singing.forEach((b, i) => lines.push({ ...b.partLines[0], label: named ? own[i] : `Voice ${i + 1}`, fixedLabel: named }));
  } else for (const b of built) lines.push(...labelLines(b.partLines, b.info, built.length));
  if (lines.length === 4 && lines.every((l) => !l.fixedLabel)) {
    ["Soprano", "Alto", "Tenor", "Bass"].forEach((name, i) => (lines[i].label = name));
  }
  lines.forEach((l, i) => (l.id = i));
  let systems = findSystems(measures, lines, staffBoxes);
  const numbered = numbers ? numberParts(lines, systems) : null;
  if (numbered?.lines) systems = findSystems(measures, numbered.lines, staffBoxes, { scoped: true });
  barAreas(systems);
  return { title: pages.find((p) => p.title)?.title || "", measures, lines: numbered?.lines ?? lines, systems, length: t, numbered: numbered?.by ?? null, partsVary: !!numbered?.vary };
}

// The lines of parts copyist read (parsePage: kind), named by the names
// printed on the music, where every part has one this knows: a sung part's
// each voice ("S. A.": Soprano, then Alto, as its lines come; "B." divided:
// Bass 1 and Bass 2), a keyboard's
// as accompaniment. null otherwise: where the page names no part, copyist
// says "Voice" or "Piano", and a piano then is only its guess (Medinaceli's
// tenor and bass staves).
const VOICE_NAMES = { s: "Soprano", sop: "Soprano", soprano: "Soprano", a: "Alto", alt: "Alto", alto: "Alto", t: "Tenor", ten: "Tenor", tenor: "Tenor", b: "Bass", bass: "Bass", bar: "Baritone", baritone: "Baritone" };
const KEYBOARD_NAMES = { org: "Organ", organ: "Organ", pno: "Piano", pf: "Piano", piano: "Piano" };
function namedLines(built) {
  if (!built.length || !built.every((b) => b.info.kind)) return null;
  const out = [];
  for (const { info, partLines } of built) {
    const words = info.name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
    if (info.kind === "keyboard") {
      const name = words.length === 1 && KEYBOARD_NAMES[words[0]];
      if (!name) return null;
      out.push(...partLines.map((l, i) => ({ ...l, label: partLines.length > 1 ? `${name} ${i + 1}` : name, fixedLabel: true, accompaniment: true })));
    } else {
      // a number after a name is its ("Soprano 1", "Tenor II")
      const names = [];
      for (const w of info.name.toLowerCase().match(/[a-z]+|\d+/g) ?? []) {
        if (names.length && names.at(-1) && /^(\d+|i{1,3}|iv)$/.test(w)) names[names.length - 1] += ` ${/\d/.test(w) ? w : w.toUpperCase()}`;
        else names.push(VOICE_NAMES[w]);
      }
      if (!names.length || !names.every(Boolean)) return null;
      // one voice divided ("B.": Bass 1 and Bass 2)
      if (names.length === 1 && partLines.length > 1) out.push(...partLines.map((l, i) => ({ ...l, label: `${names[0]} ${i + 1}`, fixedLabel: true })));
      else if (names.length === partLines.length) out.push(...partLines.map((l, i) => ({ ...l, label: names[i], fixedLabel: true })));
      else return null;
    }
  }
  // (two parts of one name, "Soprano" and "Soprano": not told apart)
  if (new Set(out.map((l) => l.label)).size < out.length) return null;
  return out.some((l) => !l.accompaniment) ? out : null;
}

// The parts, numbered from the top of the page. The reader doesn't read the
// names printed on the music, and its guess at what's a piano isn't reliable,
// so a number the singer can check ("I'm the second staff") beats a name. A
// name is only a hint, from the count: four parts are probably SATB, six SATB
// and piano (whose parts start switched off; easy to switch back on). Tried in
// turn:
// - by staff: most systems have the same staves (an SATB score, with or
//   without piano). A system with fewer (Of a Rose's piano read as one staff,
//   or not at all) must have the same staves in the same places but its last.
//   Two voices on a staff are its upper and lower lines (a divided soprano).
// - by voice: the staves change but every system has the same voices top to
//   bottom, upper before lower on a shared staff (verses on four staves, the
//   last on two).
// - as matched: parts only sit out some systems (Huron's solo staff).
// Otherwise the parts vary from system to system: { vary: true }, and the
// singer marks their part on the music instead of choosing from a list.
function numberParts(lines, systems) {
  if (!systems.length || systems.some((sys) => !sys.staves?.length)) return null;
  const rank = (id) => (lines[id].voice === "lower" ? 1 : 0);
  const onStaff = (st) => [...st.lines].sort((x, y) => rank(x) - rank(y));
  const notesIn = (id, sys, key) => lines[id].notes
    .filter((x) => x.t >= sys.start && x.t < sys.end && x.pos?.page === sys.page && (key == null || (x.staffKey ?? lines[id].staffKey) === key))
    .map((x) => ({ ...x, staffKey: x.staffKey ?? lines[id].staffKey }));
  const SATB = ["Soprano", "Alto", "Tenor", "Bass"];
  const hintsFor = (n) => (n === 4 ? SATB : n === 6 ? [...SATB, "Piano", "Piano"] : []);
  // parts: [{ main: notes, lower: notes }], hints: a name per part, or
  // [upper, lower] names for a part that's two voices on one staff.
  const build = (parts, hints) => {
    const out = [];
    parts.forEach((part, k) => {
      const two = part.lower.length > 0;
      for (const [notes, voice] of two ? [[part.main, "upper"], [part.lower, "lower"]] : [[part.main, "only"]]) {
        if (!notes.length) continue;
        const hint = (Array.isArray(hints[k]) ? hints[k][voice === "lower" ? 1 : 0] : hints[k]) ?? null;
        out.push({
          label: `Part ${k + 1}${voice === "only" ? "" : ` ${voice}`}`,
          hint,
          accompaniment: hint === "Piano" || undefined,
          staffKey: part.staffKey,
          voice,
          notes: notes.sort((x, y) => x.t - y.t),
        });
      }
    });
    out.forEach((l, i) => (l.id = i));
    return out;
  };
  const part = () => ({ main: [], lower: [], staffKey: null });
  const take = (p, id, notes, lower) => {
    p[lower ? "lower" : "main"].push(...notes);
    p.staffKey ??= lines[id].staffKey;
  };
  const byStaff = (placed, n) => {
    const parts = [...Array(n)].map(part);
    systems.forEach((sys, i) =>
      sys.staves.forEach((st, j) => {
        const ids = onStaff(st);
        ids.forEach((id, v) => take(parts[placed[i][j]], id, notesIn(id, sys, st.key), v > 0 || (ids.length === 1 && lines[id].voice === "lower")));
      }),
    );
    // Two staves of two voices each: a hymn's S+A and T+B.
    const hymn = n === 2 && parts.every((p) => p.lower.length) ? [["Soprano", "Alto"], ["Tenor", "Bass"]] : null;
    return build(parts, hymn ?? hintsFor(n));
  };

  // By staff.
  const most = (xs) => { const m = new Map(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((x, y) => y[1] - x[1])[0]; };
  const [n, usual] = most(systems.map((sys) => sys.staves.length));
  if (usual * 2 > systems.length) {
    const full = systems.filter((sys) => sys.staves.length === n);
    const keys = [...Array(n)].map((_, j) => most(full.map((sys) => sys.staves[j].key))[0]);
    const fits = (sys) => sys.staves.length === n || (sys.staves.length < n && sys.staves.slice(0, -1).every((st, j) => st.key === keys[j]));
    if (systems.every(fits)) return { lines: byStaff(systems.map((sys) => sys.staves.map((_, j) => j)), n), by: "staff" };
  }
  // By voice.
  const seqs = systems.map((sys) => sys.staves.flatMap(onStaff));
  const v = seqs[0].length;
  if (seqs.every((q) => q.length === v && new Set(q).size === v)) {
    const parts = [...Array(v)].map(part);
    systems.forEach((sys, i) => seqs[i].forEach((id, k) => take(parts[k], id, notesIn(id, sys))));
    return { lines: build(parts, hintsFor(v)), by: "voice" };
  }
  // As matched: systems with the same staves have the same parts, and smaller
  // systems only leave parts out. Numbered by the fullest system.
  const fullest = seqs.reduce((x, q) => (q.length > x.length ? q : x));
  const seen = new Map();
  const matched = systems.every((sys, i) => {
    if (!seen.has(sys.staves.length)) seen.set(sys.staves.length, seqs[i].join());
    let at = 0;
    return seen.get(sys.staves.length) === seqs[i].join() && seqs[i].every((id) => (at = fullest.indexOf(id, at) + 1) > 0);
  });
  if (matched) {
    const staves = systems[seqs.indexOf(fullest)].staves;
    const hints = hintsFor(staves.length);
    const out = staves.flatMap((st, k) => {
      const ids = onStaff(st);
      return ids.map((id, j) => {
        const voice = ids.length > 1 ? (j === 0 ? "upper" : "lower") : lines[id].voice;
        const hint = hints[k] ?? null;
        return { ...lines[id], label: `Part ${k + 1}${ids.length > 1 ? ` ${voice}` : ""}`, hint, accompaniment: hint === "Piano" || undefined, voice };
      });
    });
    out.forEach((l, i) => (l.id = i));
    return { lines: out, by: "parts" };
  }
  return { vary: true };
}

// Groups bars into systems (one row of music on a page): a new system starts
// on a new page, when a bar sits left of the previous one, or below it. For each system,
// lists its staves top to bottom with their extent on the photo and the lines
// (voices) on each, so a tap can be mapped to a staff and voice.
function findSystems(measures, lines, staffBoxes = [], { scoped = false } = {}) {
  const linesOn = new Map(); // staff key -> ids of the lines sung on it
  for (const line of lines) {
    for (const key of new Set([line.staffKey, ...line.notes.map((n) => n.staffKey).filter(Boolean)])) {
      linesOn.set(key, [...(linesOn.get(key) ?? []), line.id]);
    }
  }
  const systems = [];
  let cur = null;
  let lastBox = null;
  let lastPage = null;
  // The reader marks where each line of music starts; scores without those
  // marks (read before, or imported MusicXML) go by where the bars' notes are.
  const marked = measures.some((b) => b.newSystem);
  let lastSheet = null;
  for (const bar of measures) {
    // A new row: a new page, a bar marked as starting a line, or (unmarked)
    // back to the left or wholly below the last bar (rows that don't start at
    // the same x, e.g. one bar per staff).
    const startsRow = marked
      ? bar.sheet !== lastSheet || bar.newSystem
      : bar.box && (bar.page !== lastPage || bar.box.x0 < lastBox.x0 || bar.box.y0 > lastBox.y1);
    lastSheet = bar.sheet;
    if (!cur || startsRow) {
      cur = { index: systems.length, page: bar.page ?? (marked ? bar.sheet : lastPage), start: bar.start, bars: [] };
      systems.push(cur);
    }
    cur.bars.push(bar);
    cur.end = bar.start + bar.length;
    bar.system = cur.index;
    if (bar.box) {
      const b = bar.box;
      cur.box = cur.box
        ? { x0: Math.min(cur.box.x0, b.x0), y0: Math.min(cur.box.y0, b.y0), x1: Math.max(cur.box.x1, b.x1), y1: Math.max(cur.box.y1, b.y1) }
        : { ...b };
      lastBox = b;
      lastPage = bar.page;
    }
  }
  for (const sys of systems) {
    const staves = new Map();
    for (const line of lines) {
      for (const n of line.notes) {
        if (n.t < sys.start || n.t >= sys.end || n.pos?.page !== sys.page) continue;
        const key = n.staffKey ?? line.staffKey;
        const st = staves.get(key) ?? { key, y0: Infinity, y1: -Infinity, lines: new Set() };
        st.y0 = Math.min(st.y0, n.pos.y);
        st.y1 = Math.max(st.y1, n.pos.y);
        st.lines.add(line.id);
        staves.set(key, st);
      }
    }
    // The staves' outlines as read, which also place staves that only rest here.
    // A bar the reader put on another line of music would stretch a staff over
    // several: each staff takes the outline most of the system's bars give it.
    const boxesOf = new Map();
    for (const b of staffBoxes) {
      if (b.t < sys.start || b.t >= sys.end || b.page !== sys.page) continue;
      boxesOf.set(b.staffKey, [...(boxesOf.get(b.staffKey) ?? []), b]);
    }
    for (const [key, boxes] of boxesOf) {
      // Lines regrouped by voice share staff keys across pages: only the
      // lines with notes on this staff in this system are on it.
      const ids = scoped ? [...(staves.get(key)?.lines ?? [])] : linesOn.get(key) ?? [];
      if (!ids.length) continue;
      const overlaps = (a, b) => a.y0 < b.y1 && b.y0 < a.y1;
      const best = boxes.map((b) => boxes.filter((o) => overlaps(o, b))).sort((a, b) => b.length - a.length)[0];
      const st = staves.get(key) ?? { key, y0: Infinity, y1: -Infinity, lines: new Set() };
      Object.assign(st, {
        y0: Math.min(...best.map((b) => b.y0)),
        y1: Math.max(...best.map((b) => b.y1)),
        x0: Math.min(...best.map((b) => b.x0)),
        x1: Math.max(...best.map((b) => b.x1)),
        boxed: true,
      });
      for (const id of ids) st.lines.add(id);
      staves.set(key, st);
    }
    // A staff's second voice only counts in this system if it sings
    // something different here; otherwise it's one voice (no upper/lower).
    const heard = (id) => new Set(lines[id].notes.filter((n) => n.t >= sys.start && n.t < sys.end).map((n) => `${n.t}:${n.midi}`));
    const sameAs = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    for (const st of staves.values()) {
      const ids = [...st.lines];
      if (ids.length === 2 && sameAs(heard(ids[0]), heard(ids[1]))) st.lines.delete(ids.find((id) => lines[id].voice === "lower") ?? ids[1]);
    }
    sys.staves = [...staves.values()].map((st) => ({ ...st, lines: [...st.lines] })).sort((a, b) => a.y0 - b.y0);
    // A system with no placed notes (all rests) still has its staves' outlines.
    const outlined = sys.staves.filter((st) => st.boxed);
    if (!sys.box && outlined.length) {
      sys.box = {
        x0: Math.min(...outlined.map((st) => st.x0)),
        x1: Math.max(...outlined.map((st) => st.x1)),
        y0: Math.min(...outlined.map((st) => st.y0)),
        y1: Math.max(...outlined.map((st) => st.y1)),
      };
    }
  }
  return systems;
}

// The part of the photo that is each bar, for tapping and highlighting: the
// whole height of its system (a bar's notes may sit on one staff only), and
// across from barline to barline. The reader doesn't say where those are, but a
// bar's first note comes about half a staff's height after one; before a bar
// that doesn't start with a note it's taken as halfway from the last note.
// By the onsets, so one misplaced note can't stretch a bar over the next.
// A misread bar out of order keeps its notes' box. Without the staves' outlines
// (older readings) a line's ends are only its notes', so it isn't `barlines`.
function barAreas(systems) {
  for (const sys of systems) {
    const staves = sys.staves.filter((st) => Number.isFinite(st.y0));
    const y0 = staves.length ? Math.min(...staves.map((st) => st.y0)) : null;
    const y1 = staves.length ? Math.max(...staves.map((st) => st.y1)) : null;
    const left = Math.min(...staves.map((st) => st.x0 ?? Infinity));
    const right = Math.max(...staves.map((st) => st.x1 ?? -Infinity));
    const heights = staves.filter((st) => st.boxed).map((st) => st.y1 - st.y0).sort((a, b) => a - b);
    const lead = heights.length ? heights[heights.length >> 1] / 2 : Infinity;
    const bars = sys.bars.filter((b) => b.box && b.page === sys.page);
    const first = (b) => b.onsets?.[0]?.x ?? b.box.x0;
    const last = (b) => b.onsets?.at(-1)?.x ?? b.box.x1;
    const barline = (a, b) => {
      const gap = first(b) - last(a);
      const starts = b.sung && b.onsets?.[0]?.t < b.start + 1e-6 && sys.bars[sys.bars.indexOf(a) + 1] === b; // (not with a bar without positions between them)
      return first(b) - Math.min(gap / 2, starts ? lead : Infinity);
    };
    bars.forEach((bar, i) => {
      const x0 = i ? barline(bars[i - 1], bar) : Math.min(first(bar), left);
      const x1 = bars[i + 1] ? barline(bar, bars[i + 1]) : Math.max(last(bar), right);
      const inOrder = x0 <= first(bar) && x1 >= last(bar);
      bar.area = y0 == null || !inOrder ? { ...bar.box, ...(y0 != null && { y0, y1 }) } : { x0, x1, y0, y1, barlines: !!heights.length };
    });
    for (const bar of sys.bars) if (bar.box) bar.area ??= bar.box;
  }
}

function labelLines(partLines, info, partCount) {
  // Put back on two staves: could be singers or a piano, so no voice names
  // (a misread bit of piano called Soprano would become your part).
  if (info.restaffed) return partLines.map((l, i) => ({ ...l, label: `Part ${info.key.replace("#", ".")} line ${i + 1}` }));
  if (partLines.length === 4) {
    return partLines.map((l, i) => ({ ...l, label: ["Soprano", "Alto", "Tenor", "Bass"][i], fixedLabel: true }));
  }
  if (partLines.length === 1) {
    return [{ ...partLines[0], label: partCount > 1 ? "Solo" : "Melody" }];
  }
  return partLines.map((l, i) => ({ ...l, label: `Part ${info.key.replace("#", ".")} line ${i + 1}` }));
}

// A wide page whose staves fall in two columns side by side (an open book, or a
// page set in two columns) is two pages: the x to cut it at, or null.
// systems: per system its staves' [x0, y0, x1, y1] on the page, w x h pixels.
// The cut goes through the widest gap between the staves' left and right ends
// that lies in the middle of the page; both sides must have two or more staves,
// over the same stretch of the page's height (one above the other is not a
// spread). A page of full-width staves has no such gap.
// beside: the staves of a page to the right of the one the reader read (homr
// reads the left page only), where it saw two, with a clear gutter between:
// two pages then, however narrow the gutter (a tightly bound book, a little
// askew) and in an upright photo too. Not when they're much shorter than the
// left's: a strip of a page that runs off the photo.
export function spreadGutter(systems, w, h, beside = []) {
  const staves = systems.flat();
  if (beside.length) {
    const width = (l) => l.map((s) => s[2] - s[0]).sort((a, b) => a - b)[l.length >> 1];
    if (!staves.length || width(beside) < 0.7 * width(staves)) return null;
    return (Math.max(...staves.map((s) => s[2])) + Math.min(...beside.map((s) => s[0]))) / 2;
  }
  if (!(w > 1.15 * h)) return null;
  if (staves.length < 4) return null;
  const spans = staves.map((s) => [s[0], s[2]]).sort((a, b) => a[0] - b[0]);
  let reach = spans[0][1];
  let best = null;
  for (const [a, b] of spans.slice(1)) {
    if (a > reach && (!best || a - reach > best.gap)) best = { gap: a - reach, at: (a + reach) / 2 };
    reach = Math.max(reach, b);
  }
  if (!best || best.gap < 0.03 * w || best.at < 0.3 * w || best.at > 0.7 * w) return null;
  const left = staves.filter((s) => s[2] <= best.at);
  const right = staves.filter((s) => s[0] >= best.at);
  if (left.length < 2 || right.length < 2) return null;
  const top = (l) => Math.min(...l.map((s) => s[1]));
  const bottom = (l) => Math.max(...l.map((s) => s[3]));
  const overlap = Math.min(bottom(left), bottom(right)) - Math.max(top(left), top(right));
  return overlap >= 0.5 * Math.min(bottom(left) - top(left), bottom(right) - top(right)) ? best.at : null;
}
