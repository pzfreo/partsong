// A photo taller than a page is read at (4200) is kept at that size; a wide one,
// which may be two pages, and a smaller one stay as they were taken, and so do a
// tall one with its staves on their side (an open book, stored so) and either
// turned by hand. One with a turn tag comes out upright, and a transparent
// picture on white.
const { rotateBlob, uprightPhoto } = await import("./orient.js");
const make = async (w, h, type = "image/jpeg") => {
  const c = new OffscreenCanvas(w, h), x = c.getContext("2d");
  x.fillStyle = "#eee"; x.fillRect(0, 0, w, h);
  x.fillStyle = "#222"; // staves across, and a block in the top left corner
  for (let y = h * 0.1; y < h * 0.9; y += h / 14) for (let k = 0; k < 5; k++) x.fillRect(w * 0.08, y + k * h / 280, w * 0.84, h / 1400);
  x.fillStyle = "#c00"; x.fillRect(0, 0, w * 0.08, h * 0.05);
  return c.convertToBlob({ type, quality: 0.92 });
};
// The same picture stored on its side, with the tag that turns it back (6: 90° clockwise).
const tagged = async (blob) => {
  const b = new Uint8Array(await (await rotateBlob(blob, 270)).arrayBuffer());
  const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  return new Blob([b.slice(0, 2), new Uint8Array(exif), b.slice(2)], { type: "image/jpeg" });
};
const look = async (blob) => {
  const b = await createImageBitmap(blob, { imageOrientation: "from-image" }), c = new OffscreenCanvas(b.width, b.height), x = c.getContext("2d");
  x.drawImage(b, 0, 0);
  const [r, g] = x.getImageData(Math.round(b.width * 0.03), Math.round(b.height * 0.02), 1, 1).data;
  return { size: `${b.width}x${b.height}`, corner: r > 150 && g < 80 };
};
const out = {};
const tall = await make(4590, 8160), wide = await make(8160, 4590), small = await make(3000, 4000), square = await make(5000, 5000);
for (const [name, blob] of Object.entries({ tall, wide, small, square })) { const r = await uprightPhoto(blob); out[name] = { ...(await look(r)), same: r === blob, kB: Math.round(r.size / 1000) }; }
const t = await tagged(tall);
out.tagged = { stored: (await look(t)).size, ...(await look(await uprightPhoto(t))) };
out.turned = await look(await rotateBlob(wide, 90));
const side = await rotateBlob(wide, 90); // staves down a tall picture
out.side = { size: (await look(side)).size, same: (await uprightPhoto(side)) === side };
out.turnedBack = (await look(await rotateBlob(side, 270))).size;
const clear = new OffscreenCanvas(3000, 5000); clear.getContext("2d").fillRect(300, 300, 2400, 20);
const onWhite = await createImageBitmap(await uprightPhoto(await clear.convertToBlob({ type: "image/png" }))), w1 = new OffscreenCanvas(1, 1);
w1.getContext("2d").drawImage(onWhite, 5, 5, 1, 1, 0, 0, 1, 1); out.clear = [onWhite.height, ...w1.getContext("2d").getImageData(0, 0, 1, 1).data];
out.ok = out.tall.size === "2362x4200" && out.tall.corner && !out.tall.same && out.wide.same && out.small.same && out.square.same
  && out.tagged.size === "2362x4200" && out.tagged.corner && out.turned.size === "4590x8160"
  && out.side.same && out.turnedBack === "8160x4590" && out.clear[0] === 4200 && out.clear[1] > 250;
window.result = out;
