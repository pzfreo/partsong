// Which pages of a PDF go to the reader when copyist leaves bars unread
// (pdf-drawing.js, unreadPages).
//   node tests/unread-pages.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { unreadPages } = await import("data:text/javascript;base64," + readFileSync(new URL("../pdf-drawing.js", import.meta.url)).toString("base64"));

// four pages of ten bars, six staves each
const score = (changes = {}) => ({
  bars: Array.from({ length: 40 }, (_, i) => ({ bar: String(i + 1), page: Math.floor(i / 10), staves: Array.from({ length: 6 }, (_, k) => [`V${k}`, 0, 0]) })),
  unread: 2, unreadBars: ["3", "35"], ...changes,
});
// only the pages with an unread bar
assert.deepEqual([...unreadPages(score())], [0, 3]);
// a page read without them all is no use: every page has one
assert.equal(unreadPages(score({ unread: 4, unreadBars: ["1", "11", "21", "31"] })), null);
// more than an eighth of the staves' bars
assert.equal(unreadPages(score({ unread: 31 })), null);
// a line of music that shows fewer staves than another
const short = score();
short.bars[20].staves.pop();
assert.equal(unreadPages(short), null);
// a bar that's nowhere on a page
assert.equal(unreadPages(score({ unreadBars: ["3", "99"] })), null);
// pages with no music (a cover) aren't among them
const cover = score();
cover.bars.forEach((b) => b.page++);
assert.deepEqual([...unreadPages(cover)], [1, 4]);
console.log("ok");
