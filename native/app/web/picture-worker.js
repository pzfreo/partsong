// A picture to a JPEG or PNG, for native-reader.js: off the page, where the
// webview gets to it at once.
self.onmessage = async ({ data: { bitmap, options } }) => {
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await canvas.convertToBlob(options);
    canvas.width = canvas.height = 0;
    self.postMessage({ blob });
  } catch (e) {
    self.postMessage({ error: String(e?.message ?? e) });
  }
};
