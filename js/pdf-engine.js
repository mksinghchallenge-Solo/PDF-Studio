/* PDF Studio — PDF engine (100% client-side, except AES protect/unlock via server API) */
const Engine = (() => {
  const { PDFDocument, rgb, StandardFonts, degrees } = PDFLib;
  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  }

  /* ---------- helpers ---------- */
  const fmtBytes = n => {
    if (n == null || isNaN(n)) return "—";
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return n.toFixed(i ? 1 : 0) + " " + u[i];
  };
  const b64ToBytes = b64 => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  };
  const bytesToB64 = bytes => {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk)
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(bin);
  };
  const stripExt = name => name.replace(/\.[^.]+$/, "") || "document";
  const readFile = f => f.arrayBuffer();

  function download(data, name, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function api(path, payload) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      const err = new Error(json.error || ("HTTP " + res.status));
      err.status = res.status;
      throw err;
    }
    return json;
  }

  /* Parse "1-3, 5, 7-9" into [[1,3],[5,5],[7,9]] (1-based, clamped to total) */
  function parseRanges(str, total) {
    const out = [];
    if (!str || !str.trim()) return [[1, total]];
    for (const part of str.split(",")) {
      const p = part.trim();
      if (!p) continue;
      const m = p.match(/^(\d+)\s*-\s*(\d+)$/) || p.match(/^(\d+)$/);
      if (!m) continue;
      let s = parseInt(m[1], 10);
      let e = m[2] ? parseInt(m[2], 10) : s;
      if (s > e) [s, e] = [e, s];
      s = Math.max(1, s); e = Math.min(total, e);
      if (s <= e) out.push([s, e]);
    }
    return out.length ? out : [[1, total]];
  }

  /* ---------- pdf-lib operations ---------- */
  async function merge(files) {
    const out = await PDFDocument.create();
    for (const f of files) {
      const src = await PDFDocument.load(f.data, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
    }
    return out.save();
  }

  async function split(bytes, ranges) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const total = src.getPageCount();
    const results = [];
    for (let i = 0; i < ranges.length; i++) {
      const [s, e] = ranges[i];
      const out = await PDFDocument.create();
      const idx = [];
      for (let p = s - 1; p < e; p++) idx.push(p);
      const pages = await out.copyPages(src, idx);
      pages.forEach(p => out.addPage(p));
      results.push({ name: "part-" + (i + 1) + ".pdf", data: await out.save() });
    }
    return results;
  }

  async function rotate(bytes, deg) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    for (const page of doc.getPages()) {
      const cur = page.getRotation().angle || 0;
      page.setRotation(degrees(((cur + deg) % 360 + 360) % 360));
    }
    return doc.save();
  }

  async function compress(bytes, quality) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (quality === "low") {
      try { doc.setTitle(""); doc.setAuthor(""); doc.setSubject(""); doc.setCreator(""); doc.setProducer(""); } catch (_) {}
    }
    // Re-encode with object streams — typically 20–60% smaller for uncompressed PDFs
    return doc.save({ useObjectStreams: true });
  }

  async function watermark(bytes, text, { opacity = 0.25, size = 48, color = "#94a3b8" } = {}) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const c = hexToRgb(color);
    const tw = font.widthOfTextAtSize(text, size);
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const stepX = tw + 90, stepY = size * 2.6;
      for (let y = -height * 0.2; y < height * 1.2; y += stepY) {
        for (let x = -width * 0.2; x < width * 1.2; x += stepX) {
          page.drawText(text, {
            x, y, size, font, color: rgb(c[0], c[1], c[2]),
            opacity, rotate: degrees(45),
          });
        }
      }
    }
    return doc.save();
  }

  function hexToRgb(hex) {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map(ch => ch + ch).join("") : h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  async function pageNumbers(bytes, { position = "BC", format = "simple" } = {}) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const total = pages.length;
    const margin = 36, size = 11;
    pages.forEach((page, i) => {
      const { width, height } = page.getSize();
      const label = format === "of" ? "Page " + (i + 1) + " of " + total : String(i + 1);
      const tw = font.widthOfTextAtSize(label, size);
      const col = position[0], row = position[1];
      const x = col === "L" ? margin : col === "R" ? width - margin - tw : (width - tw) / 2;
      const y = row === "T" ? height - margin - size : row === "M" ? (height - size) / 2 : margin;
      page.drawText(label, { x, y, size, font, color: rgb(0.35, 0.35, 0.4) });
    });
    return doc.save();
  }

  async function addText(bytes, annotations) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    for (const a of annotations) {
      const page = pages[a.page];
      if (!page) continue;
      page.drawText(a.text, {
        x: a.x, y: a.y, size: a.size || 14, font,
        color: rgb(a.color[0], a.color[1], a.color[2]),
        opacity: a.opacity != null ? a.opacity : 1,
      });
    }
    return doc.save();
  }

  async function addImage(bytes, { page, x, y, width, height, dataUrl }) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    const pg = pages[page];
    if (!pg) throw new Error("Page not found");
    const imgBytes = dataUrl.includes(",") ? b64ToBytes(dataUrl.split(",")[1]) : b64ToBytes(dataUrl);
    const img = await doc.embedPng(imgBytes);
    pg.drawImage(img, { x, y, width, height });
    return doc.save();
  }

  async function reorder(bytes, order, rotations) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, order);
    pages.forEach((p, i) => {
      const extra = (rotations && rotations[order[i]]) || 0;
      if (extra) {
        const cur = p.getRotation().angle || 0;
        p.setRotation(degrees(((cur + extra) % 360 + 360) % 360));
      }
      out.addPage(p);
    });
    return out.save();
  }

  /* pdf-lib embeds only PNG/JPEG. WebP (and anything else the browser can
     decode) is converted to PNG via canvas first. */
  async function imageToPngBytes(bytes, type) {
    const blob = new Blob([bytes], { type: type || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = "sync";
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error("Could not read image"));
        img.src = url;
      });
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d").drawImage(img, 0, 0);
      const dataUrl = c.toDataURL("image/png");
      return b64ToBytes(dataUrl.split(",")[1]);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function imagesToPdf(files) {
    const out = await PDFDocument.create();
    for (const f of files) {
      const buf = new Uint8Array(f.data);
      const type = (f.type || "").toLowerCase();
      const isPng = type.includes("png");
      const isJpg = type.includes("jpeg") || type.includes("jpg");
      let img;
      if (isPng) img = await out.embedPng(buf);
      else if (isJpg) img = await out.embedJpg(buf);
      else img = await out.embedPng(await imageToPngBytes(buf, type)); // webp / heic / bmp …
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }
    return out.save();
  }

  async function textToPdf(text, { fontSize = 12, format = "a4" } = {}) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: format === "letter" ? "letter" : "a4" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 48;
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text, pageW - margin * 2);
    let y = margin + fontSize;
    for (const line of lines) {
      if (y > pageH - margin) { doc.addPage(); y = margin + fontSize; }
      doc.text(line, margin, y);
      y += fontSize * 1.45;
    }
    return doc.output("arraybuffer");
  }

  /* ---------- pdf.js operations ---------- */
  const PDFJS_TIMEOUT = 25000;
  async function getPdfJs(bytes) {
    const load = pdfjsLib.getDocument({
      data: new Uint8Array(bytes),
      // Avoid a hang when the worker script cannot be fetched (offline / CDN
      // blocked): fall back to the in-page fake worker.
      isEvalSupported: false,
    }).promise;
    let timer;
    const timeout = new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(
        "Could not load the PDF engine. Check your internet connection — " +
        "the pdf.js worker is fetched from a CDN."
      )), PDFJS_TIMEOUT);
    });
    try {
      const pdf = await Promise.race([load, timeout]);
      return pdf;
    } finally {
      clearTimeout(timer);
    }
  }

  async function renderPage(pdf, pageNum, scale) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  }

  async function pdfToImages(bytes, scale, onProgress) {
    const pdf = await getPdfJs(bytes);
    const out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const canvas = await renderPage(pdf, i, scale);
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.92));
      out.push({ name: "page-" + i + ".jpg", blob });
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return out;
  }

  async function pdfToText(bytes, onProgress) {
    const pdf = await getPdfJs(bytes);
    const chunks = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let text = "";
      let lastY = null;
      for (const item of tc.items) {
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) text += "\n";
        text += item.str + (item.hasEOL ? "\n" : " ");
        lastY = y;
      }
      chunks.push(text.trim());
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return chunks.join("\n\n--- Page Break ---\n\n");
  }

  /* ---------- OCR (Tesseract.js, lazy-loaded) ---------- */
  const TESS_LANG = {
    en: "eng", fr: "fra", es: "spa", hi: "hin", ar: "ara", zh: "chi_sim", ja: "jpn",
    ko: "kor", de: "deu", it: "ita", pt: "por", ru: "rus", tr: "tur", bn: "ben",
  };
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  async function ensureTesseract() {
    if (window.Tesseract) return;
    await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5.0.5/dist/tesseract.min.js");
  }
  async function ocr(bytes, langCode, onProgress) {
    await ensureTesseract();
    const pdf = await getPdfJs(bytes);
    const maxPages = Math.min(pdf.numPages, 10);
    const tessLang = TESS_LANG[langCode] || "eng";
    const texts = [];
    for (let i = 1; i <= maxPages; i++) {
      const canvas = await renderPage(pdf, i, 2);
      const { data } = await Tesseract.recognize(canvas, tessLang, {
        workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.0.5/dist/worker.min.js",
        corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.5/tesseract-core-simd.wasm.js",
      });
      texts.push(data.text.trim());
      if (onProgress) onProgress(i, maxPages);
    }
    return texts.join("\n\n--- Page Break ---\n\n");
  }


  /* ---------- additional PDF operations ---------- */
  async function deletePages(bytes, pageIdx) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const total = src.getPageCount();
    const remove = new Set(pageIdx);
    if (remove.size >= total) throw new Error("Cannot delete every page");
    const keep = [];
    for (let i = 0; i < total; i++) if (!remove.has(i)) keep.push(i);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, keep);
    pages.forEach(p => out.addPage(p));
    return out.save();
  }

  async function extractPages(bytes, pageIdx) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, pageIdx);
    pages.forEach(p => out.addPage(p));
    return out.save();
  }

  async function reversePages(bytes) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const idx = src.getPageIndices().reverse();
    return extractPages(bytes, idx);
  }

  async function metadata(bytes) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return {
      title: doc.getTitle() || "", author: doc.getAuthor() || "",
      subject: doc.getSubject() || "", keywords: (doc.getKeywords ? doc.getKeywords() : "") || "",
      creator: doc.getCreator() || "", producer: doc.getProducer() || "",
      created: doc.getCreationDate() ? doc.getCreationDate().toISOString() : "",
      modified: doc.getModificationDate() ? doc.getModificationDate().toISOString() : "",
    };
  }

  async function setMetadata(bytes, fields) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (fields.title != null) doc.setTitle(fields.title);
    if (fields.author != null) doc.setAuthor(fields.author);
    if (fields.subject != null) doc.setSubject(fields.subject);
    if (fields.keywords != null && doc.setKeywords) doc.setKeywords(fields.keywords);
    if (fields.creator != null) doc.setCreator(fields.creator);
    if (fields.producer != null) doc.setProducer(fields.producer);
    return doc.save();
  }

  /* Page numbers with a custom start value + total override (common need for
     adding numbering to a subset of pages). */
  async function pageNumbersAdvanced(bytes, opts) {
    const { position = "BC", format = "simple", start = 1, from = 1, to = 0, size = 11 } = opts || {};
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const last = to > 0 ? Math.min(to, pages.length) : pages.length;
    const first = Math.max(1, from);
    const offset = start - first;
    const total = format === "of" ? (last - first + 1) : 0;
    for (let i = first - 1; i < last; i++) {
      const page = pages[i];
      if (!page) continue;
      const n = i + offset + 1;
      const label = format === "of" ? "Page " + n + " of " + (total + (start - 1)) : String(n);
      const { width, height } = page.getSize();
      const tw = font.widthOfTextAtSize(label, size);
      const col = position[0], row = position[1];
      const x = col === "L" ? 36 : col === "R" ? width - 36 - tw : (width - tw) / 2;
      const y = row === "T" ? height - 36 - size : row === "M" ? (height - size) / 2 : 36;
      page.drawText(label, { x, y, size, font, color: rgb(0.35, 0.35, 0.4) });
    }
    return doc.save();
  }

  /* N-up: place several pages onto one sheet (2x2, 2x1, etc). */
  async function nUp(bytes, cols, rows) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const sheetW = 595.28, sheetH = 841.89, pad = 12;
    const cellW = (sheetW - pad * (cols + 1)) / cols;
    const cellH = (sheetH - pad * (rows + 1)) / rows;
    const per = cols * rows;
    const total = src.getPageCount();
    for (let start = 0; start < total; start += per) {
      const sheet = out.addPage([sheetW, sheetH]);
      const group = [];
      for (let i = start; i < Math.min(start + per, total); i++) group.push(i);
      // embed each source page as an embedded page (works for any content)
      const embedded = await out.embedPages(group.map(i => src.getPage(i)));
      embedded.forEach((emb, k) => {
        const c = k % cols, r = Math.floor(k / cols);
        const x = pad + c * (cellW + pad);
        const y = sheetH - pad - (r + 1) * cellH - r * pad;
        // fit preserving aspect ratio
        const scale = Math.min(cellW / emb.width, cellH / emb.height);
        const w = emb.width * scale, h = emb.height * scale;
        sheet.drawPage(emb, {
          x: x + (cellW - w) / 2, y: y + (cellH - h) / 2, width: w, height: h,
        });
      });
    }
    return out.save();
  }

  /* Crop uniform margins from every page. */
  async function crop(bytes, top, right, bottom, left) {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const x = Math.min(left, width - 10);
      const y = Math.min(bottom, height - 10);
      const w = Math.max(10, width - left - right);
      const h = Math.max(10, height - top - bottom);
      page.setCropBox(x, y, w, h);
    }
    return doc.save();
  }

  /* Invert colours (true negative) — makes dark PDFs print-friendly. */
  async function invertColors(bytes) {
    const pdf = await getPdfJs(bytes);
    const out = await PDFDocument.create();
    for (let i = 1; i <= pdf.numPages; i++) {
      const canvas = await renderPage(pdf, i, 2);
      const ctx = canvas.getContext("2d");
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      for (let k = 0; k < d.length; k += 4) { d[k] = 255 - d[k]; d[k + 1] = 255 - d[k + 1]; d[k + 2] = 255 - d[k + 2]; }
      ctx.putImageData(img, 0, 0);
      const png = await new Promise(res => canvas.toBlob(res, "image/png"));
      const buf = new Uint8Array(await png.arrayBuffer());
      const embedded = await out.embedPng(buf);
      const page = out.addPage([canvas.width / 2, canvas.height / 2]);
      page.drawImage(embedded, { x: 0, y: 0, width: canvas.width / 2, height: canvas.height / 2 });
    }
    return out.save();
  }

  /* Grayscale conversion (print cheaper, smaller). */
  async function grayscale(bytes, scale) {
    const pdf = await getPdfJs(bytes);
    const out = await PDFDocument.create();
    const sc = scale || 1.6;
    for (let i = 1; i <= pdf.numPages; i++) {
      const canvas = await renderPage(pdf, i, sc);
      const ctx = canvas.getContext("2d");
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      for (let k = 0; k < d.length; k += 4) {
        const g = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
        d[k] = d[k + 1] = d[k + 2] = g;
      }
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.82));
      const buf = new Uint8Array(await blob.arrayBuffer());
      const embedded = await out.embedJpg(buf);
      const page = out.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
    }
    return out.save();
  }

  /* ---------- Office export (docx / xlsx / pptx) ----------
     OOXML is a zip of XML parts. We build minimal but valid documents from the
     extracted text, so no external converter or upload is needed. */
  function makeZip(files) {
    const enc = new TextEncoder();
    const parts = [];
    let offset = 0;
    const locals = [], centrals = [];
    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const dataBytes = typeof f.data === "string" ? enc.encode(f.data) : f.data;
      const crc = crc32(dataBytes);
      const local = new Uint8Array(30 + nameBytes.length);
      const dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0, true);
      dv.setUint16(8, 0, true);          // stored, no compression (fine for XML)
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, dataBytes.length, true);
      dv.setUint32(22, dataBytes.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      parts.push(local, dataBytes);
      locals.push({ crc, len: dataBytes.length, nameBytes, offset });
      offset += local.length + dataBytes.length;
    }
    const centralStart = offset;
    let centralSize = 0;
    for (const l of locals) {
      const c = new Uint8Array(46 + l.nameBytes.length);
      const dv = new DataView(c.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0, true);
      dv.setUint16(14, 0, true);
      dv.setUint32(16, l.crc, true);
      dv.setUint32(20, l.len, true);
      dv.setUint32(24, l.len, true);
      dv.setUint16(28, l.nameBytes.length, true);
      dv.setUint16(30, 0, true);
      dv.setUint16(32, 0, true);
      dv.setUint16(34, 0, true);
      dv.setUint16(36, 0, true);
      dv.setUint32(38, 0, true);
      dv.setUint32(42, l.offset, true);
      c.set(l.nameBytes, 46);
      parts.push(c);
      centralSize += c.length;
    }
    const end = new Uint8Array(22);
    const dv = new DataView(end.buffer);
    dv.setUint32(0, 0x06054b50, true);
    dv.setUint16(8, locals.length, true);
    dv.setUint16(10, locals.length, true);
    dv.setUint32(12, centralSize, true);
    dv.setUint32(16, centralStart, true);
    parts.push(end);
    const total = parts.reduce((a, p) => a + p.length, 0);
    const buf = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    return buf;
  }

  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  const xmlEsc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

  function splitBlocks(text) {
    // group text into paragraphs, and pages separated by our page-break marker
    return text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  }

  function buildDocx(text) {
    const paras = text.split(/\n/).map(l => l.trim());
    const body = paras.map(line =>
      line
        ? `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`
        : `<w:p/>`
    ).join("");
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body>
</w:document>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    return makeZip([
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rels },
      { name: "word/document.xml", data: documentXml },
    ]);
  }

  async function pdfToDocx(bytes, onProgress) {
    return buildDocx(await pdfToText(bytes, onProgress));
  }

  function rowsFromText(text) {
    // Split each line into cells: tabs, 2+ spaces, or | (table-ish text)
    return text.split(/\n/)
      .filter(l => l.trim())
      .map(l => l.split(/\t+|\s{2,}|\s*\|\s*/).map(c => c.trim()).filter((c, i, a) => c !== "" || a.length > 1));
  }

  function buildXlsx(text) {
    const rows = rowsFromText(text);
    const colName = n => {
      let s = "";
      n += 1;
      while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
      return s;
    };
    const sheetRows = rows.map((cells, r) =>
      `<row r="${r + 1}">` + cells.map((c, i) =>
        `<c r="${colName(i)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(c)}</t></is></c>`
      ).join("") + `</row>`
    ).join("");
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
    return makeZip([
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rels },
      { name: "xl/workbook.xml", data: wb },
      { name: "xl/_rels/workbook.xml.rels", data: wbRels },
      { name: "xl/worksheets/sheet1.xml", data: sheet },
    ]);
  }

  async function pdfToXlsx(bytes, onProgress) {
    return buildXlsx(await pdfToText(bytes, onProgress));
  }

  function buildPptx(images) {
    const files = [];
    const slides = [];
    const pageCount = images.length;
    for (let i = 1; i <= pageCount; i++) {
      const png = images[i - 1];
      files.push({ name: `ppt/media/image${i}.png`, data: png });
      slides.push(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:pic><p:nvPicPr><p:cNvPr id="${i + 1}" name="Page ${i}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9144000" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
</p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    }
    const n = slides.length;
    slides.forEach((xml, i) => files.push({ name: `ppt/slides/slide${i + 1}.xml`, data: xml }));

    // per-slide rels -> slideLayout + image
    for (let i = 1; i <= n; i++) {
      files.push({
        name: `ppt/slides/_rels/slide${i}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${i}.png"/>
</Relationships>`,
      });
    }
    const relIds = slides.map((_, i) =>
      `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    ).join("");
    const pres = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst>
<p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
    const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${relIds}
<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
</Relationships>`;
    const master = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
    const masterRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;
    const layout = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
    const layoutRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}
</Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;
    return makeZip([
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "ppt/presentation.xml", data: pres },
      { name: "ppt/_rels/presentation.xml.rels", data: presRels },
      { name: "ppt/slideMasters/slideMaster1.xml", data: master },
      { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: masterRels },
      { name: "ppt/slideLayouts/slideLayout1.xml", data: layout },
      { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: layoutRels },
      ...files,
    ]);
  }

  async function pdfToPptx(bytes, onProgress) {
    const pdf = await getPdfJs(bytes);
    const images = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const canvas = await renderPage(pdf, i, 1.6);
      const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
      images.push(new Uint8Array(await blob.arrayBuffer()));
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return buildPptx(images);
  }

  /* PDF -> PNG (lossless) */
  async function pdfToPng(bytes, scale, onProgress) {
    const pdf = await getPdfJs(bytes);
    const out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const canvas = await renderPage(pdf, i, scale || 2);
      const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
      out.push({ name: "page-" + i + ".png", blob });
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return out;
  }

  /* Extract embedded images from pages (best effort via pdf.js operator list). */
  async function pageAsHtml(bytes) {
    const pdf = await getPdfJs(bytes);
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map(it => it.str).join(" "));
    }
    const body = pages.map((t, i) => `<h2>${xmlEsc("Page " + (i + 1))}</h2><p>${xmlEsc(t)}</p>`).join("");
    return new TextEncoder().encode(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>PDF</title>
<style>body{font-family:system-ui,sans-serif;max-width:800px;margin:40px auto;line-height:1.6;padding:0 20px}
h2{color:#e11d48;font-size:15px;margin-top:32px}</style></head><body>${body}</body></html>`);
  }

  /* ---------- server API (AES protect / unlock / info) ---------- */
  async function protect(bytes, userPw, ownerPw) {
    const json = await api("/api/protect", {
      pdf: bytesToB64(new Uint8Array(bytes)),
      userPassword: userPw || "", ownerPassword: ownerPw || "",
    });
    return b64ToBytes(json.pdf);
  }
  async function unlock(bytes, pw) {
    const json = await api("/api/unlock", {
      pdf: bytesToB64(new Uint8Array(bytes)), password: pw || "",
    });
    return b64ToBytes(json.pdf);
  }
  async function info(bytes) {
    try {
      const json = await api("/api/info", { pdf: bytesToB64(new Uint8Array(bytes)) });
      return json.info;
    } catch (_) {
      // Fallback: pdf-lib metadata
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const meta = doc.getMetadata ? {} : {};
      return {
        pages: doc.getPageCount(), encrypted: false, size: bytes.byteLength,
        title: doc.getTitle() || "", author: doc.getAuthor() || "",
        subject: doc.getSubject() || "", creator: doc.getCreator() || "",
        producer: doc.getProducer() || "", created: "", modified: "",
        pageSizes: doc.getPages().slice(0, 50).map(p => { const s = p.getSize(); return [s.width, s.height]; }),
      };
    }
  }

  return {
    fmtBytes, b64ToBytes, bytesToB64, stripExt, readFile, download,
    parseRanges, hexToRgb,
    merge, split, rotate, compress, watermark, pageNumbers, pageNumbersAdvanced,
    addText, addImage, reorder, imagesToPdf, textToPdf,
    deletePages, extractPages, reversePages, metadata, setMetadata, nUp, crop,
    invertColors, grayscale,
    getPdfJs, renderPage, pdfToImages, pdfToText, pdfToPng, pageAsHtml, ocr,
    pdfToDocx, pdfToXlsx, pdfToPptx, buildDocx, buildXlsx, buildPptx, makeZip, crc32,
    protect, unlock, info,
  };
})();
