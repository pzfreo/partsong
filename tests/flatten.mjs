// flatten.js: a page askew and curled comes out with its staves level, a flat
// one is left as it was, and so is a picture with no music on it.
// node tests/flatten.mjs
import assert from "node:assert";
import { flatten } from "../flatten.js";

const [W, H] = [1500, 2000];
// Ten staves on grey paper on a dark table; turn in degrees, curl as the most the lines rise at the left.
function page(turn, curl, staves = 10) {
  const px = new Uint8ClampedArray(W * H * 4);
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x - W / 2) * cos + (y - H / 2) * sin + W / 2;
    let v = (y - H / 2) * cos - (x - W / 2) * sin + H / 2;
    v += curl * Math.max(0, 1 - u / 700) ** 2;
    let c = u < 150 || u > 1350 || v < 150 || v > 1850 ? 70 : 215;
    if (u > 220 && u < 1280) for (let s = 0; s < staves; s++) for (let l = 0; l < 5; l++) if (Math.abs(v - (300 + s * 150 + l * 12)) < 1.1) c = 60;
    px.fill(c, (y * W + x) * 4, (y * W + x) * 4 + 3);
    px[(y * W + x) * 4 + 3] = 255;
  }
  return px;
}
const shapeOf = (px, w, h) => {
  const said = {};
  flatten(px, w, h, said);
  return said;
};

for (const [turn, curl] of [[8, 0], [-6, 0], [0, 90], [5, 90], [-10, 70]]) {
  const said = {};
  const flat = flatten(page(turn, curl), W, H, said);
  assert(flat, `turn ${turn}, curl ${curl}: flattened`);
  const after = shapeOf(flat.px, flat.w, flat.h);
  assert(Math.abs(after.turn) < 0.4 && after.bend < 0.03, `turn ${turn}, curl ${curl}: level afterwards, not ${JSON.stringify(after)}`);
  // All of the music is still there: ten staves down a line through the middle.
  let lines = 0;
  for (let y = 1, was = false; y < flat.h; y++) {
    const dark = flat.px[(y * flat.w + (flat.w >> 1)) * 4] < 150;
    if (dark && !was) lines++;
    was = dark;
  }
  assert(lines >= 50 && lines <= 52, `turn ${turn}, curl ${curl}: ${lines} lines`);
}
assert.equal(flatten(page(0, 0), W, H), null, "a flat page is left");
assert.equal(flatten(page(1.5, 0), W, H), null, "a page a little askew is left");
assert.equal(flatten(page(9, 60, 0), W, H), null, "no music: left");
console.log("ok");
