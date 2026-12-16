// Phones held flat over a page often save the photo sideways: staff lines that
// run top to bottom. Each small patch of the photo votes by itself, for lines
// across or lines down, by what's darker than its own paper. (Judged over the
// whole photo, the grain of a wooden table outweighed the staves, and a page a
// few degrees askew had no sharp rows: of 292 upright pages 62 were turned onto
// their side, and the reader found next to no music.) Only patches about as
// bright as the page vote: in a wide photo there can be more table than page.
// A pale striped cloth can still be taken for staves.

const SAMPLE = 1400; // analysis size, long side
const PATCH = 64;
const TILT = 12; // lines may rise or fall this much across a patch (about 11 degrees)
const FAINT = 0.07; // darker than the paper by less than this is paper
const LINES = 0.03; // a patch whose profile changes less than this has no lines to vote with
const PAGE = 0.8; // a patch darker than this much of the brightest ones isn't the page
const ENOUGH = 8; // patches with lines down, at the least, to call a page sideways

function luminance(bitmap) {
  const scale = Math.min(1, SAMPLE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 0; // its memory back now, not when collected
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  return { lum, w, h };
}

// True when the staff lines run top-to-bottom.
export function isSideways(bitmap) {
  const { lum, w, h } = luminance(bitmap);
  const size = PATCH + 2 * TILT + 2;
  const rows = new Float32Array(size);
  const cols = new Float32Array(size);
  // Energy of a profile's sharp changes: high when it's a comb of thin lines.
  const comb = (p) => {
    let e = 0;
    for (let i = 1; i < size; i++) e += (p[i] - p[i - 1]) ** 2;
    return e;
  };
  const papers = [];
  const votes = []; // how bright its paper is, and 1 for lines down, -1 for lines across
  for (let top = 0; top + PATCH <= h; top += PATCH) {
    for (let left = 0; left + PATCH <= w; left += PATCH) {
      const sample = [];
      for (let y = top; y < top + PATCH; y += 4) for (let x = left; x < left + PATCH; x += 4) sample.push(lum[y * w + x]);
      const paper = sample.sort((a, b) => a - b)[Math.floor(sample.length * 0.8)];
      papers.push(paper);
      if (paper < 40) continue; // nearly black: no paper
      const ink = []; // x, y, how dark
      for (let y = 0; y < PATCH; y++) {
        for (let x = 0; x < PATCH; x++) {
          const dark = 1 - lum[(top + y) * w + left + x] / paper;
          if (dark > FAINT) ink.push(x, y, dark / PATCH);
        }
      }
      // The sharpest either way, at any slight tilt.
      let r = 0;
      let c = 0;
      for (let tilt = -TILT; tilt <= TILT; tilt += 2) {
        rows.fill(0);
        cols.fill(0);
        for (let i = 0; i < ink.length; i += 3) {
          rows[Math.round(ink[i + 1] + (ink[i] / PATCH) * tilt) + TILT + 1] += ink[i + 2];
          cols[Math.round(ink[i] + (ink[i + 1] / PATCH) * tilt) + TILT + 1] += ink[i + 2];
        }
        r = Math.max(r, comb(rows));
        c = Math.max(c, comb(cols));
      }
      if (r > LINES && r > 1.5 * c) votes.push([paper, -1]);
      if (c > LINES && c > 1.5 * r) votes.push([paper, 1]);
    }
  }
  const bright = papers.sort((a, b) => a - b)[Math.floor(papers.length * 0.95)];
  const onPage = votes.filter(([paper]) => paper >= PAGE * bright);
  const down = onPage.filter(([, way]) => way > 0).length;
  // Clearly: turning a page that was right is worse than leaving one that wasn't.
  return down >= ENOUGH && down > 2 * (onPage.length - down);
}

// EXIF orientation tag (1-8) of a JPEG, or 1 if absent.
async function exifOrientation(blob) {
  const v = new DataView(await blob.slice(0, 128 * 1024).arrayBuffer());
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let p = 2;
  while (p + 4 < v.byteLength) {
    const marker = v.getUint16(p);
    const len = v.getUint16(p + 2);
    if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) {
      const tiff = p + 10;
      const le = v.getUint16(tiff) === 0x4949;
      const ifd = tiff + v.getUint32(tiff + 4, le);
      const count = v.getUint16(ifd, le);
      for (let i = 0; i < count; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > v.byteLength) break;
        if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
      }
      return 1;
    }
    if ((marker & 0xff00) !== 0xff00) break;
    p += 2 + len;
  }
  return 1;
}

// The most a page is read at (normalise, in app.js): a taller photo is kept at
// this size. The same music, about 40% smaller to keep (an 8160-high photo: 4.0
// MB, now 2.4), and the Android app's reader can open it itself. A photo wider
// than it's tall stays as taken, and so does a tall one with its staves on
// their side: it may be two pages, cut from its full size (cutPhoto), so that
// each half has all its detail.
const MOST = 4200;

const TAG_TURN = { 1: 0, 3: 180, 6: 90, 8: 270 }; // clockwise turn the tag applies

// Makes a phone photo upright. Cameras store the sensor's landscape pixels
// plus an EXIF tag saying how to turn them; held flat over a page, the phone
// can't tell which way is up and writes a landscape tag (1 or 3). The pixels
// are the same as for a portrait shot, which a rear camera turns 90°
// clockwise, so a sideways page gets that turn from its stored pixels.
// Only a photo shown wider than it's tall: that's how those come out, and a
// tall one is nearly always right already. The singer is asked to check each
// page, and can turn it.
// Returns the original blob if it's already upright, and no taller than a page is read at.
export async function uprightPhoto(blob) {
  const shown = await createImageBitmap(blob, { imageOrientation: "from-image" });
  let sideways = false;
  try {
    sideways = shown.width > shown.height && isSideways(shown);
  } catch {} // (no memory to look: kept as it is, rather than lost)
  if (!sideways) {
    if (shown.height > shown.width && shown.height > MOST) {
      try {
        if (!isSideways(shown)) return await bitmapToBlob(shown, 0, MOST);
      } catch {} // (no memory for it: as it was taken)
    }
    shown.close();
    return blob;
  }
  // Turn needed from the displayed image = 90° minus what the tag already did.
  const turn = (360 + 90 - (TAG_TURN[await exifOrientation(blob)] ?? 0)) % 360;
  return bitmapToBlob(shown, turn === 90 || turn === 270 ? turn : 90, MOST);
}

export async function rotateBlob(blob, degrees) {
  return bitmapToBlob(await createImageBitmap(blob, { imageOrientation: "from-image" }), degrees);
}

// most: the tallest it may be.
async function bitmapToBlob(bmp, degrees, most = Infinity, type = "image/jpeg") {
  const swap = degrees % 180 !== 0;
  const [w, h] = swap ? [bmp.height, bmp.width] : [bmp.width, bmp.height];
  const scale = h > w ? Math.min(1, most / h) : 1;
  const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // (a JPEG has no transparency: a picture that does came out black)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  bmp.close();
  const blob = await canvas.convertToBlob({ type, quality: 0.92 });
  canvas.width = canvas.height = 0; // its memory back now, not when collected (see pdf-pages.js)
  return blob;
}
