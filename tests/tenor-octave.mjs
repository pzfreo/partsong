// When a tenor in a treble clef is taken down an octave (score.js, buildScore):
// in a plain treble clef beside a piano, with four voices; not where the clef
// has its little 8 (the notes come at their sounding pitch), nor where there
// are five voices, the third a soprano.
//   node tests/tenor-octave.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { buildScore } = await import("data:text/javascript;base64," + readFileSync(new URL("../score.js", import.meta.url)).toString("base64"));

const part = (clef, midis, staves = 1) => ({
  staves, clef, restaffed: false, kind: null, name: "",
  measures: [0, 1].map(() => ({
    notes: midis.flatMap((m, k) => [0, 2].map((start) => ({ start, dur: 2, staff: staves > 1 ? k + 1 : 1, voice: String(k + 1), midi: m + start, step: 30, tag: null }))),
    length: 4, meter: 4, newSystem: false, repeatForward: false, repeatBackward: false, endingStart: [], endingStop: false,
  })),
});
const line = (k, ...parts) => buildScore([{ title: "", copyist: false, parts: [...parts, part("G", [72, 48], 2)] }]).lines[k].notes[0].midi;
assert.equal(line(2, part("G", [72]), part("G", [67]), part("G", [72]), part("F", [48])), 60);
assert.equal(line(2, part("G", [72]), part("G", [67]), part("G8", [60]), part("F", [48])), 60);
// (a divided first part is two lines)
assert.equal(line(3, part("G", [64, 60]), part("G", [72]), part("G", [69]), part("G", [69]), part("G", [64])), 69);
assert.equal(line(2, part("G", [72]), part("G", [71]), part("G", [69]), part("G", [64]), part("G", [64, 60])), 69);
console.log("ok");
