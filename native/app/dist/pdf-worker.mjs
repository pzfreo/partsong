// pdf.js's worker, after what an older WebView lacks (older-webview.js).
import "./older-webview.js";
await import("./lib/pdfjs-dist@6.4.299/build/pdf.worker.min.mjs");
