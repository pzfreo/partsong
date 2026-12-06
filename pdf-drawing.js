// A program-made PDF's drawing, page by page: its staves, systems, music
// glyphs and upright lines, read from the PDF's vectors by copyist
// (github.com/fermata-music/copyist, MIT/Apache-2.0; omr/partsong_pdf.wasm,
// built from pdf-rs/). The reader takes a page's staves from it instead of
// finding them with segnet: seconds less a page on a phone, and every staff
// found (segnet missed 2 of Mysteries' 12 a page). A page with no staves
// drawn as lines (a scan, a photo, some engravers) gets null: segnet reads it.

let module = null;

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
