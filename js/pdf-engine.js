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
  async function getPdfJs(bytes) {
    return pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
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
    merge, split, rotate, compress, watermark, pageNumbers,
    addText, addImage, reorder, imagesToPdf, textToPdf,
    getPdfJs, renderPage, pdfToImages, pdfToText, ocr,
    protect, unlock, info,
  };
})();
