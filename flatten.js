// A photo of a page that's askew or curled (a book held open, a sheet that
// won't lie flat) is flattened before it's added: each fault costs the reader
// some notes, and a careless photo has several (of the ten test scores' notes,
// 80 in 100 were right on careless photos as taken, 94 once flattened). The
// flattened picture is the page from then on, so the singer sees what was read
// and every position is on it.
//
// How: the slope of the staff lines is measured in small patches all over the
// photo; the page is turned by the usual one, and a smooth curve through what's
// left says how far each point has to move up or down for the lines to run
// level. No model, nothing to download. A page that's nearly flat already is
// left as it was taken: making its picture again only softens it.
//
// Also a worker (app.js): { bitmap } in, { blob } or {} (left alone) out.

const SMALL = 1600; // analysis size, long side: a staff line is 1-2 pixels
const N = 72; // a patch
const STEP = 48; // from one patch to the next
const MOST_SLOPE = 0.4; // lines rising or falling more than this (22 degrees) aren't looked for
const INK = 0.05; // darker than its paper by this much is a line
const KNOTS = 9; // points across the music, between which the slope changes evenly
// Paper at least this bright, against the page's: darker is the table. (Wood
// grain on a pale table can still pass for lines, and a page small in the
// photo be bent by it; at 0.6 paper in shadow goes too, and 3 of the 77
// careless test pages weren't flattened.)
const PAPER = 0.45;
const ENOUGH = 60; // patches with lines in, to know a page's shape by
// What's worth putting right: degrees askew, and how much the slope changes
// across the page. Below these (the test scores' good photos: up to 3.5 and
// 0.14) the reader copes, and lost a note in 100 to the picture being remade.
const TURNED = 4;
const BENT = 0.15;
const MOST = 4200; // the longest side a page is read at (normalise, in app.js)

// The photo's brightness, made small: { a, w, h, scale }.
function smaller(px, W, H) {
  const scale = Math.min(1, SMALL / Math.max(W, H));
  const w = Math.max(1, Math.floor(W * scale));
  const h = Math.max(1, Math.floor(H * scale));
  const a = new Float32Array(w * h);
  const n = new Uint16Array(w * h);
  const col = new Int32Array(W);
  for (let x = 0; x < W; x++) col[x] = Math.min(w - 1, Math.floor(x * scale));
  for (let y = 0, i = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(y * scale)) * w;
    for (let x = 0; x < W; x++, i += 4) {
      const j = row + col[x];
      a[j] += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      n[j]++;
    }
  }
  for (let j = 0; j < a.length; j++) a[j] /= n[j];
  return { a, w, h, scale };
}

// How bright the paper is, a value for each 8 x 8 block: the brightest near it, smoothed.
function paperOf(a, w, h) {
  const bw = Math.ceil(w / 8);
  const bh = Math.ceil(h / 8);
  let p = new Float32Array(bw * bh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const b = (y >> 3) * bw + (x >> 3);
    if (a[y * w + x] > p[b]) p[b] = a[y * w + x];
  }
  const near = (from, r, of) => {
    const out = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      let v = 0;
      let n = 0;
      for (let j = Math.max(0, y - r); j <= Math.min(bh - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(bw - 1, x + r); i++) {
        v = of === "most" ? Math.max(v, from[j * bw + i]) : v + from[j * bw + i];
        n++;
      }
      out[y * bw + x] = of === "most" ? v : v / n;
    }
    return out;
  };
  p = near(near(p, 1, "most"), 1, "mean");
  const bright = Float32Array.from(p).sort()[Math.floor(p.length * 0.95)];
  return { p, bw, bright };
}

// Thin dark strokes only, each as a part of its paper's brightness: what a
// stroke 7 pixels tall or more would fill in is taken off (noteheads, a table).
function strokes(a, w, h, { p, bw }) {
  const sm = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w;
    const at = y * w;
    const down = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - 1);
      const r = Math.min(w - 1, x + 1);
      const row = (o) => 0.166 * a[o + l] + 0.668 * a[o + x] + 0.166 * a[o + r];
      sm[at + x] = 0.166 * row(up) + 0.668 * row(at) + 0.166 * row(down);
    }
  }
  const column = (from, least) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = from[y * w + x];
      for (let j = Math.max(0, y - 3); j <= Math.min(h - 1, y + 3); j++) {
        const q = from[j * w + x];
        if (least ? q < v : q > v) v = q;
      }
      out[y * w + x] = v;
    }
    return out;
  };
  const filled = column(column(sm, false), true);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const d = (filled[i] - sm[i]) / Math.max(1, p[(y >> 3) * bw + (x >> 3)]);
    filled[i] = d < INK ? 0 : Math.min(d, 0.4);
  }
  return filled;
}

// The slope of the lines in each patch that has some: [{ x, y, slope, weight }], in small pixels.
function slopes({ a, w, h }) {
  const paper = paperOf(a, w, h);
  const d = strokes(a, w, h, paper);
  const BINS = Math.ceil(N * (1 + MOST_SLOPE)) * 3 + 12;
  const bins = new Float32Array(BINS);
  const once = new Float32Array(BINS);
  const ink = new Float32Array(N * N * 3);
  let n = 0;
  // The rows' darkness, added up along this slope: a comb of sharp lines when it's the lines' own.
  const sharp = (slope) => {
    bins.fill(0);
    const from = (N / 2) * MOST_SLOPE + 1;
    for (let i = 0; i < n; i += 3) bins[Math.round((ink[i + 1] - slope * ink[i] + from) * 3) + 3] += ink[i + 2];
    // (smoothed, twice over five thirds of a pixel: else a slope of none, which every row falls exactly on, looks sharpest)
    let e = 0;
    let s = 0;
    for (let i = 0; i < BINS; i++) once[i] = s += bins[i] - (i >= 5 ? bins[i - 5] : 0);
    s = 0;
    const k = 3 / 25 / N;
    let [p1, p2, p3] = [0, 0, 0];
    for (let i = 0; i < BINS; i++) {
      s += once[i] - (i >= 5 ? once[i - 5] : 0);
      const v = s * k;
      e += (v - p3) ** 2;
      [p1, p2, p3] = [v, p1, p2];
    }
    return e;
  };
  const found = [];
  const COARSE = 0.02;
  const tries = Math.round(MOST_SLOPE / COARSE);
  for (let top = 0; top + N <= h; top += STEP) for (let left = 0; left + N <= w; left += STEP) {
    if (paper.p[((top + N / 2) >> 3) * paper.bw + ((left + N / 2) >> 3)] < PAPER * paper.bright) continue; // the table
    n = 0;
    let sum = 0;
    for (let y = 0; y < N; y++) for (let x = 0, i = (top + y) * w + left; x < N; x++, i++) if (d[i]) {
      ink[n++] = x - N / 2;
      ink[n++] = y;
      ink[n++] = d[i];
      sum += d[i];
    }
    if (sum < N / 2) continue;
    const e = [];
    for (let t = -tries; t <= tries; t++) e.push(sharp(t * COARSE));
    const best = e.indexOf(Math.max(...e));
    if (best === 0 || best === e.length - 1) continue;
    // Closer, and between two tries by the curve through the best three.
    const c = (best - tries) * COARSE;
    const f = [-2, -1, 0, 1, 2].map((t) => (t === 0 ? e[best] : t === -2 ? e[best - 1] : t === 2 ? e[best + 1] : sharp(c + (t * COARSE) / 2)));
    const m = Math.min(3, Math.max(1, f.indexOf(Math.max(...f))));
    const bend = f[m - 1] - 2 * f[m] + f[m + 1];
    const slope = c + (COARSE / 2) * (m - 2 + (bend < 0 ? Math.max(-1, Math.min(1, (0.5 * (f[m - 1] - f[m + 1])) / bend)) : 0));
    const usual = [...e].sort((p, q) => p - q)[e.length >> 1];
    if (f[m] < 0.01 || f[m] < 2.5 * usual) continue; // no lines, or as much one way as another
    found.push({ x: left + N / 2, y: top + N / 2, slope, weight: Math.min(f[m], 0.1) });
  }
  return found;
}

const at = (values, part) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * part))];

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p], b[i], b[p]] = [A[p], A[i], b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      if (!f) continue;
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c];
    b[i] /= A[i][i];
  }
  return b;
}

// The slope anywhere on the page, from the patches': a value at each knot
// across the music and how much it changes from the page's top to its foot.
// A patch far from the rest (words, a beam) counts for less each time round.
function fit(found, h) {
  const lo = at(found.map((f) => f.x), 0.01);
  const hi = Math.max(lo + 1, at(found.map((f) => f.x), 0.99));
  const top = at(found.map((f) => f.y), 0.01);
  const foot = at(found.map((f) => f.y), 0.99);
  const place = (x, y) => {
    const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo))) * (KNOTS - 1);
    const i = Math.min(KNOTS - 2, Math.floor(t));
    return [i, t - i, (Math.min(foot, Math.max(top, y)) / h) * 2 - 1];
  };
  const rows = found.map((f) => {
    const [i, t, v] = place(f.x, f.y);
    return { at: [i, i + 1, KNOTS + i, KNOTS + i + 1], by: [1 - t, t, (1 - t) * v, t * v], slope: f.slope, weight: f.weight, w: f.weight };
  });
  const total = found.reduce((s, f) => s + f.weight, 0) / 20;
  let c;
  for (let round = 0; round < 12; round++) {
    const A = Array.from({ length: 2 * KNOTS }, () => new Float64Array(2 * KNOTS));
    const b = new Float64Array(2 * KNOTS);
    for (const r of rows) for (let i = 0; i < 4; i++) {
      b[r.at[i]] += r.w * r.by[i] * r.slope;
      for (let j = 0; j < 4; j++) A[r.at[i]][r.at[j]] += r.w * r.by[i] * r.by[j];
    }
    // Smooth: neighbouring knots change alike, and the change down the page is small.
    const alike = (from, by, much) => {
      for (let i = 0; i < by.length; i++) for (let j = 0; j < by.length; j++) A[from + i][from + j] += much * total * by[i] * by[j];
    };
    for (let i = 0; i + 2 < KNOTS; i++) {
      alike(i, [1, -2, 1], 0.15);
      alike(KNOTS + i, [1, -2, 1], 1);
    }
    for (let i = 0; i + 1 < KNOTS; i++) alike(KNOTS + i, [-1, 1], 0.15);
    for (let i = 0; i < KNOTS; i++) alike(KNOTS + i, [1], 0.1);
    for (let i = 0; i < 2 * KNOTS; i++) A[i][i] += 1e-9;
    c = solve(A, b);
    for (const r of rows) r.fit = r.at.reduce((s, k, i) => s + r.by[i] * c[k], 0);
    const off = Math.max(2.5 * at(rows.map((r) => Math.abs(r.slope - r.fit)), 0.5), 0.006) * (round < 4 ? 3 : 1);
    for (const r of rows) r.w = r.weight / (1 + ((r.slope - r.fit) / off) ** 2) ** 2;
  }
  const slope = (x, y) => {
    const [i, t, v] = place(x, y);
    return (1 - t) * (c[i] + v * c[KNOTS + i]) + t * (c[i + 1] + v * c[KNOTS + i + 1]);
  };
  const fitted = rows.map((r) => r.fit);
  return { slope, bend: at(fitted, 0.97) - at(fitted, 0.03) };
}

// How a photo's page lies: null when there's too little music to say.
// { turn (degrees), bend, map }, map(u, v) being where on the small photo the
// flattened page's (u, v) is, for a page w x h with room for all of the photo.
export function shape(small) {
  const { w, h } = small;
  const found = slopes(small);
  if (found.length < ENOUGH) return null;
  // The usual slope, by weight.
  const order = [...found].sort((a, b) => a.slope - b.slope);
  let half = order.reduce((s, f) => s + f.weight, 0) / 2;
  const usual = order.find((f) => (half -= f.weight) <= 0).slope;
  const turn = Math.atan(usual);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  // The page turned upright, in a frame that holds all of the photo.
  const W = Math.ceil(w * cos + h * Math.abs(sin));
  const H = Math.ceil(h * cos + w * Math.abs(sin));
  const upright = found.map((f) => {
    const [x, y] = [f.x - w / 2, f.y - h / 2];
    return { x: x * cos + y * sin + W / 2, y: y * cos - x * sin + H / 2, slope: Math.tan(Math.atan(f.slope) - turn), weight: f.weight };
  });
  const { slope, bend } = fit(upright, H);
  // Each row of the flattened page is a line followed across the turned one, from its middle outwards.
  const CELL = 8;
  const cols = Math.ceil(W / CELL) + 1;
  const mid = cols >> 1;
  const follow = (v) => {
    const line = new Float32Array(cols);
    line[mid] = v;
    for (let i = mid + 1; i < cols; i++) line[i] = line[i - 1] + CELL * slope((i - 1) * CELL, line[i - 1]);
    for (let i = mid - 1; i >= 0; i--) line[i] = line[i + 1] - CELL * slope((i + 1) * CELL, line[i + 1]);
    return line;
  };
  // (Room above and below for what moves past the frame's edges.)
  const above = Math.min(H / 8, Math.max(0, ...follow(0)));
  const below = Math.min(H / 8, Math.max(0, H - Math.min(...follow(H))));
  const tall = Math.ceil(H + above + below);
  const lines = [];
  for (let v = 0; v <= tall + CELL; v += CELL) lines.push(follow(v - above));
  // A cell's corners on the small photo: x and y at column i, row j.
  const corner = (i, j) => {
    const [x, y] = [Math.min(i, cols - 1) * CELL - W / 2, lines[Math.min(j, lines.length - 1)][Math.min(i, cols - 1)] - H / 2];
    return [x * cos - y * sin + w / 2, x * sin + y * cos + h / 2];
  };
  return { turn: (turn * 180) / Math.PI, bend, w: W, h: tall, cell: CELL, corner, patches: found.length };
}

// The photo's pixels (RGBA) as those of its page laid flat: { px, w, h }, or
// null for a page that's left as it was taken. said: what was found, for tests.
export function flatten(px, W, H, said = {}) {
  const small = smaller(px, W, H);
  const s = shape(small);
  Object.assign(said, s && { turn: s.turn, bend: s.bend, patches: s.patches });
  if (!s || (Math.abs(s.turn) < TURNED && s.bend < BENT)) return null;
  const k = Math.min(1 / small.scale, MOST / Math.max(s.w, s.h)); // small pixels to the page's
  const w = Math.floor(s.w * k);
  const h = Math.floor(s.h * k);
  const out = new Uint8ClampedArray(w * h * 4);
  // Past the photo's edges: the colour round them (lines drawn out from them could be taken for staves).
  const edge = [0, 0, 0];
  let n = 0;
  const add = (x, y) => {
    for (let c = 0; c < 3; c++) edge[c] += px[(y * W + x) * 4 + c];
    n++;
  };
  for (let x = 0; x < W; x += 8) add(x, 0), add(x, H - 1);
  for (let y = 0; y < H; y += 8) add(0, y), add(W - 1, y);
  const [r, g, b] = edge.map((v) => v / n);
  const cell = s.cell * k;
  const up = 1 / small.scale;
  for (let j = 0; j * cell < h; j++) for (let i = 0; i * cell < w; i++) {
    const [a, c, d, e] = [s.corner(i, j), s.corner(i + 1, j), s.corner(i, j + 1), s.corner(i + 1, j + 1)];
    for (let y = Math.ceil(j * cell); y < Math.min(h, (j + 1) * cell); y++) {
      const t = y / cell - j;
      // Across the cell, evenly from its left side to its right.
      const x0 = (a[0] + (d[0] - a[0]) * t) * up - 0.5;
      const y0 = (a[1] + (d[1] - a[1]) * t) * up - 0.5;
      const dx = ((c[0] + (e[0] - c[0]) * t) * up - 0.5 - x0) / cell;
      const dy = ((c[1] + (e[1] - c[1]) * t) * up - 0.5 - y0) / cell;
      for (let x = Math.ceil(i * cell); x < Math.min(w, (i + 1) * cell); x++) {
        const sx = x0 + dx * (x - i * cell);
        const sy = y0 + dy * (x - i * cell);
        const o = (y * w + x) * 4;
        out[o + 3] = 255;
        if (sx < 0 || sy < 0 || sx >= W - 1 || sy >= H - 1) {
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          continue;
        }
        const ix = sx | 0;
        const iy = sy | 0;
        const fx = sx - ix;
        const fy = sy - iy;
        const p = (iy * W + ix) * 4;
        const q = p + W * 4;
        const [k00, k10, k01, k11] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        out[o] = px[p] * k00 + px[p + 4] * k10 + px[q] * k01 + px[q + 4] * k11;
        out[o + 1] = px[p + 1] * k00 + px[p + 5] * k10 + px[q + 1] * k01 + px[q + 5] * k11;
        out[o + 2] = px[p + 2] * k00 + px[p + 6] * k10 + px[q + 2] * k01 + px[q + 6] * k11;
      }
    }
  }
  return { px: out, w, h };
}

// In the worker: a picture in, its page laid flat out, or nothing for one to leave as it is.
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data: { bitmap } }) => {
    try {
      const k = Math.min(1, MOST / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff"; // (a transparent picture's page, as normalise has it)
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const said = {};
      const flat = flatten(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, said);
      let blob = null;
      if (flat) {
        [canvas.width, canvas.height] = [flat.w, flat.h];
        ctx.putImageData(new ImageData(flat.px, flat.w, flat.h), 0, 0);
        blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      }
      canvas.width = canvas.height = 0; // its memory back now, not when collected (see pdf-pages.js)
      self.postMessage({ blob, said });
    } catch (e) {
      self.postMessage({ error: String(e?.message ?? e) });
    }
  };
}
