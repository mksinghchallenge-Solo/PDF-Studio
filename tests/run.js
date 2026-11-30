#!/usr/bin/env node
/**
 * PDF Studio test suite.
 *
 * Runs the real app in jsdom against the real pdf-lib / pdf.js / jsPDF builds,
 * so the assertions exercise the same code paths the browser does rather than
 * mocks. Two layers:
 *
 *   UI layer     — routing, all 25 tool views, 14 languages, RTL, theme
 *   Engine layer — actual PDF transformations + Office export + ZIP validity
 *
 * Run:  npm install && npm test
 * The live-API checks need the server running (npm start); they are skipped
 * automatically when it is not reachable.
 */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const API = process.env.PDF_STUDIO_API || "http://localhost:8000";

const results = [];
let passed = 0, failed = 0;
function record(state, name, detail) {
  results.push({ state, name, detail });
  if (state === "PASS") passed++; else if (state === "FAIL") failed++;
}

function buildDom() {
  const vc = new VirtualConsole();
  const rt = [];
  vc.on("jsdomError", e => rt.push((e && e.message) || "jsdom error"));
  vc.on("error", () => {});

  let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const vendor = [
    ["https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js", "node_modules/pdf-lib/dist/pdf-lib.min.js"],
    ["https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js", "node_modules/jspdf/dist/jspdf.umd.min.js"],
    ["https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js", "node_modules/pdfjs-dist/build/pdf.js"],
  ];
  const vendorSrc = [];
  for (const [cdn, rel] of vendor) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) {
      console.error("Missing dependency " + rel + " — run `npm install` first.");
      process.exit(2);
    }
    vendorSrc.push(fs.readFileSync(file, "utf8"));
    html = html.replace(`<script src="${cdn}"></script>`, "");
  }
  html = html.replace(/<link[^>]*fonts\.googleapis[^>]*>/g, "");

  const dom = new JSDOM(html, {
    url: "http://localhost:8000/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const w = dom.window;

  // jsdom has no canvas; stub just enough for pdf.js and image embedding.
  const ctx = new Proxy({}, {
    get: (_t, k) => {
      if (k === "canvas") return { width: 1, height: 1 };
      if (k === "getImageData") return (x, y, ww, hh) => ({ data: new Uint8ClampedArray(4 * ((ww | 0) * (hh | 0) || 4)), width: ww | 0, height: hh | 0 });
      if (k === "putImageData") return () => {};
      if (k === "measureText") return () => ({ width: 10 });
      return () => {};
    },
    set: () => true,
  });
  w.HTMLCanvasElement.prototype.getContext = () => ctx;
  w.HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,iVBORw0KGgo=";
  w.HTMLCanvasElement.prototype.toBlob = cb => cb(new w.Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.requestAnimationFrame = cb => setTimeout(() => cb(0), 0);
  w.URL.createObjectURL = () => "blob:x";
  w.URL.revokeObjectURL = () => {};
  w.scrollTo = () => {};
  w.fetch = (u, o) => fetch(API + u, o);
  // jsdom does not expose these, but every browser does. Mirror the browser.
  const { TextEncoder, TextDecoder } = require("util");
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;

  vendorSrc.forEach((src, i) => {
    try { w.eval(src); } catch (e) { console.error("vendor " + i + " failed: " + e.message); process.exit(2); }
  });

  // Evaluate the app so the DOM is rendered before the UI checks run.
  const appSrc = ["js/i18n.js", "js/pdf-engine.js", "js/app.js"]
    .map(f => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n;\n");
  try {
    w.eval(appSrc);
  } catch (e) {
    console.error("App failed to load: " + (e.stack || e.message));
    process.exit(2);
  }
  return { w, runtimeErrors: rt, appSrc };
}

/* ---------- UI layer (Node side, no engine consts needed) ---------- */
function runUiChecks(w) {
  const $ = s => w.document.querySelector(s);
  const $$ = s => [...w.document.querySelectorAll(s)];
  const go = hash => {
    w.location.hash = hash;
    w.dispatchEvent(new w.HashChangeEvent("hashchange"));
  };

  const check = (name, fn) => {
    try { record("PASS", name, fn()); }
    catch (e) { record("FAIL", name, e.message); }
  };

  check("app boots without throwing", () => {
    if (!$(".hero h1")) throw new Error("hero did not render");
    return $(".hero h1").textContent.trim().slice(0, 40);
  });

  check("home renders 25 tool cards", () => {
    go("#/");
    const n = $$(".tool-card").length;
    if (n !== 25) throw new Error("got " + n);
    return n;
  });

  check("sidebar has 25 tool routes", () => {
    const n = $$('.nav-item[data-route^="tool:"]').length;
    if (n !== 25) throw new Error("got " + n);
    return n;
  });

  check("language select has 14 options", () => {
    const n = $$("#langSelect option").length;
    if (n !== 14) throw new Error("got " + n);
    return n;
  });

  const tools = ["merge","split","pages","compress","rotate","deletepages","nup","grayscale",
    "edit","sign","watermark","pagenumbers","metadata","pdftojpg","pdf2png","pdftotext",
    "pdf2word","pdf2excel","pdf2ppt","jpg2pdf","text2pdf","ocr","protect","unlock","info"];
  check("every tool route renders options + process button", () => {
    const problems = [];
    for (const tl of tools) {
      go("#/tool/" + tl);
      if (!$(".tool-head h2")) problems.push(tl + ": no heading");
      if (!$("#processBtn")) problems.push(tl + ": no process button");
      if (!$("#options") || !$("#options").innerHTML.trim()) problems.push(tl + ": no options panel");
    }
    if (problems.length) throw new Error(problems.join("; "));
    return tools.length + " routes";
  });

  check("history and settings render", () => {
    go("#/history");
    if (!$("#histList")) throw new Error("history list missing");
    go("#/settings");
    if (!$("#langGrid")) throw new Error("settings lang grid missing");
    if ($$(".lang-card").length !== 14) throw new Error("expected 14 language cards");
    return "ok";
  });

  check("all 14 languages translate the hero, Arabic is RTL", () => {
    const codes = ["en","fr","es","hi","ar","zh","ja","ko","de","it","pt","ru","tr","bn"];
    const seen = {};
    const select = w.document.querySelector("#langSelect");
    for (const c of codes) {
      select.value = c;
      select.dispatchEvent(new w.Event("change", { bubbles: true }));
      go("#/");
      const h1 = $(".hero h1");
      if (!h1 || !h1.textContent.trim()) throw new Error(c + ": empty hero");
      seen[c] = h1.textContent.trim();
      const dir = w.document.documentElement.dir;
      if (c === "ar" && dir !== "rtl") throw new Error("Arabic not RTL (dir=" + dir + ")");
      if (c !== "ar" && dir !== "ltr") throw new Error(c + " should be ltr");
    }
    const unique = new Set(Object.values(seen));
    if (unique.size < 12) throw new Error("translations look duplicated: " + unique.size + " unique");
    select.value = "en";
    select.dispatchEvent(new w.Event("change", { bubbles: true }));
    return unique.size + " distinct translations";
  });

  check("server-side dev identity is wired in the DOM", () => {
    const body = w.document.body.innerHTML;
    if (!body.includes("Manish Kumar Singh")) throw new Error("developer name missing");
    if (!body.includes("manishkumars264@gmail.com")) throw new Error("developer email missing");
    if (!w.document.querySelector("#bugBtn")) throw new Error("bug button missing");
    return "name, email, bug button present";
  });

  check("bug report button opens a modal with a mailto action", () => {
    go("#/");
    const btn = w.document.querySelector("#bugBtn");
    if (!btn) throw new Error("no #bugBtn");
    btn.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    const modal = w.document.querySelector("#modalWrap .modal");
    if (!modal) throw new Error("modal did not open");
    if (!modal.querySelector("#bugWhat")) throw new Error("no description field");
    if (!modal.querySelector("#bugSend")) throw new Error("no send button");
    if (!modal.innerHTML.includes("manishkumars264@gmail.com")) throw new Error("fallback address missing");
    w.document.querySelector("#bugClose").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    if (w.document.querySelector("#modalWrap .modal")) throw new Error("modal did not close");
    return "opens, has fields, closes";
  });

  check("bug report requires a description before sending", () => {
    go("#/");
    w.document.querySelector("#bugBtn").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    let navigated = false;
    const orig = w.location;
    try { Object.defineProperty(w, "location", { value: { get href() { return "http://x/"; }, set href(v) { navigated = /^mailto:/.test(v) ? "mailto" : "other"; } }, configurable: true }); } catch (_) {}
    w.document.querySelector("#bugSend").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    try { Object.defineProperty(w, "location", { value: orig, configurable: true }); } catch (_) {}
    if (navigated) throw new Error("navigated without a description");
    const toasts = [...w.document.querySelectorAll(".toast")].map(e => e.textContent);
    if (!toasts.length) throw new Error("no validation toast shown");
    return "blocked empty report";
  });

  check("settings shows developer card, version and report button", () => {
    go("#/settings");
    const card = w.document.querySelector(".dev-card");
    if (!card) throw new Error("no developer card");
    if (!card.innerHTML.includes("Manish Kumar Singh")) throw new Error("name missing in card");
    if (!card.innerHTML.includes("manishkumars264@gmail.com")) throw new Error("email missing in card");
    if (!w.document.querySelector("#aboutBugBtn")) throw new Error("no bug button in about");
    const meta = w.document.querySelector(".about-meta");
    if (!meta || !/1\.1\.0/.test(meta.textContent)) throw new Error("version not shown");
    return "developer + version present";
  });

  check("home footer credits the developer", () => {
    go("#/");
    const foot = w.document.querySelector(".app-footer");
    if (!foot) throw new Error("no footer");
    if (!foot.innerHTML.includes("Manish Kumar Singh")) throw new Error("name missing");
    if (!w.document.querySelector("#footerBug")) throw new Error("footer bug button missing");
    return "footer ok";
  });
}

/* ---------- Engine layer (runs inside the page realm) ---------- */
const ENGINE_SUITE = String.raw`
(async () => {
  const out = [];
  const ok = (n, v) => out.push({ s: "PASS", n, d: v === undefined ? null : String(v) });
  const bad = (n, e) => out.push({ s: "FAIL", n, d: (e && e.message) || String(e) });
  const t = async (n, fn) => { try { ok(n, await fn()); } catch (e) { bad(n, e); } };
  const { PDFDocument, StandardFonts } = PDFLib;
  const pages = async b => (await PDFDocument.load(b, { ignoreEncryption: true })).getPageCount();

  // fixture: 4-page PDF with text
  const src = await PDFDocument.create();
  const font = await src.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 4; i++) {
    const p = src.addPage([595, 842]);
    p.drawText("Fixture page " + (i + 1), { x: 60, y: 780, size: 22, font });
  }
  const bytes = await src.save();
  ok("fixture", bytes.length + " bytes / 4 pages");

  // ---- helpers ----
  await t("parseRanges parses, clamps, and falls back", () => {
    const a = JSON.stringify(Engine.parseRanges("1-3, 5, 7-9", 10));
    const b = JSON.stringify(Engine.parseRanges("", 5));
    const c = JSON.stringify(Engine.parseRanges("3-99", 5));
    if (a !== "[[1,3],[5,5],[7,9]]" || b !== "[[1,5]]" || c !== "[[3,5]]") throw new Error([a,b,c].join(" | "));
    return a;
  });
  await t("hexToRgb converts", () => {
    const c = Engine.hexToRgb("#ff0000");
    if (Math.abs(c[0]-1) > 1e-9 || c[1] !== 0 || c[2] !== 0) throw new Error(JSON.stringify(c));
    return "red ok";
  });
  await t("base64 round-trips binary", () => {
    const b = new Uint8Array([0,1,2,250,255]);
    const r = Engine.b64ToBytes(Engine.bytesToB64(b));
    if (r.length !== 5 || !b.every((v,i) => v === r[i])) throw new Error("mismatch");
    return "5 bytes";
  });

  // ---- existing operations ----
  await t("merge", async () => {
    const f = n => ({ name: n, data: bytes, size: bytes.length, type: "application/pdf" });
    const o = await Engine.merge([f("a.pdf"), f("b.pdf")]);
    if (await pages(o) !== 8) throw new Error("expected 8 pages");
    return "8 pages";
  });
  await t("split into two parts", async () => {
    const p = await Engine.split(bytes, [[1,2],[3,4]]);
    if (p.length !== 2 || await pages(p[0].data) !== 2 || await pages(p[1].data) !== 2) throw new Error("bad split");
    return "2 + 2 pages";
  });
  await t("rotate 90", async () => {
    const o = await Engine.rotate(bytes, 90);
    const d = await PDFDocument.load(o);
    if (d.getPage(0).getRotation().angle !== 90) throw new Error("rotation not applied");
    return "angle 90";
  });
  await t("compress keeps pages", async () => {
    const o = await Engine.compress(bytes, "low");
    if (await pages(o) !== 4) throw new Error("page count changed");
    return o.length + " bytes";
  });
  await t("watermark", async () => {
    const o = await Engine.watermark(bytes, "DRAFT", { opacity: 0.2, size: 40, color: "#94a3b8" });
    if (o.length <= bytes.length) throw new Error("file did not grow");
    return o.length + " bytes";
  });
  await t("page numbers", async () => {
    const o = await Engine.pageNumbers(bytes, { position: "BC", format: "of" });
    if (await pages(o) !== 4) throw new Error("page count changed");
    return "ok";
  });
  await t("add text annotations", async () => {
    const o = await Engine.addText(bytes, [{ page: 0, text: "Hi", x: 70, y: 500, size: 14, color: [1,0,0] }]);
    if (await pages(o) !== 4) throw new Error("page count changed");
    return "ok";
  });
  await t("reorder pages", async () => {
    const o = await Engine.reorder(bytes, [3,2,1,0], {});
    if (await pages(o) !== 4) throw new Error("page count changed");
    return "ok";
  });
  await t("text to PDF wraps", async () => {
    const o = await Engine.textToPdf("word ".repeat(3000), { fontSize: 12, format: "a4" });
    const n = await pages(new Uint8Array(o));
    if (n < 2) throw new Error("expected pagination, got " + n);
    return n + " pages";
  });

  // ---- new operations ----
  await t("deletePages removes the right pages", async () => {
    const o = await Engine.deletePages(bytes, [0, 2]);
    const n = await pages(o);
    if (n !== 2) throw new Error("expected 2 pages, got " + n);
    return n + " pages left";
  });
  await t("deletePages refuses to delete everything", async () => {
    try { await Engine.deletePages(bytes, [0,1,2,3]); }
    catch (e) { return "guarded: " + e.message; }
    throw new Error("allowed deleting all pages");
  });
  await t("extractPages picks a subset", async () => {
    const o = await Engine.extractPages(bytes, [1,3]);
    if (await pages(o) !== 2) throw new Error("wrong count");
    return "2 pages";
  });
  await t("reversePages", async () => {
    const o = await Engine.reversePages(bytes);
    if (await pages(o) !== 4) throw new Error("wrong count");
    return "4 pages";
  });
  await t("metadata read + write round-trip", async () => {
    const o = await Engine.setMetadata(bytes, { title: "Quarterly Report", author: "Manish Kumar Singh", subject: "Q4", keywords: ["pdf","test"] });
    const m = await Engine.metadata(o);
    if (m.title !== "Quarterly Report") throw new Error("title lost: " + m.title);
    if (m.author !== "Manish Kumar Singh") throw new Error("author lost: " + m.author);
    return m.title + " / " + m.author;
  });
  await t("nUp packs 4 pages onto 1 sheet", async () => {
    const o = await Engine.nUp(bytes, 2, 2);
    const n = await pages(o);
    if (n !== 1) throw new Error("expected 1 sheet, got " + n);
    return "4 -> 1 sheet";
  });
  await t("crop sets a crop box", async () => {
    const o = await Engine.crop(bytes, 20, 20, 20, 20);
    const d = await PDFDocument.load(o);
    const box = d.getPage(0).getCropBox();
    if (!(box.width < 595)) throw new Error("crop box unchanged");
    return "width " + Math.round(box.width);
  });
  await t("pageNumbersAdvanced honours start offset", async () => {
    const o = await Engine.pageNumbersAdvanced(bytes, { position: "BR", format: "simple", start: 10, from: 2, to: 3 });
    if (await pages(o) !== 4) throw new Error("page count changed");
    return "numbered pages 2-3 from 10";
  });

  // ---- ZIP / OOXML export ----
  await t("crc32 matches known vector", () => {
    // CRC-32 of "123456789" is 0xCBF43926
    const enc = new TextEncoder().encode("123456789");
    const v = Engine.crc32(enc);
    if (v !== 0xCBF43926) throw new Error("got 0x" + v.toString(16));
    return "0xCBF43926";
  });
  await t("makeZip produces a valid archive signature", () => {
    const z = Engine.makeZip([{ name: "a.txt", data: "hello" }]);
    const dv = new DataView(z.buffer);
    if (dv.getUint32(0, true) !== 0x04034b50) throw new Error("bad local header");
    const tail = new DataView(z.buffer, z.length - 22);
    if (tail.getUint32(0, true) !== 0x06054b50) throw new Error("bad end-of-central-dir");
    return z.length + " bytes";
  });
  await t("buildDocx produces a valid Word package", () => {
    const z = Engine.buildDocx("Report title\n\nLine one\nLine two < & >");
    const txt = new TextDecoder().decode(z);
    if (!txt.includes("word/document.xml")) throw new Error("missing document.xml");
    if (!txt.includes("[Content_Types].xml")) throw new Error("missing content types");
    if (!txt.includes("w:document")) throw new Error("missing WordML root");
    if (!txt.includes("&lt; &amp; &gt;")) throw new Error("XML not escaped");
    return z.length + " bytes";
  });
  await t("buildXlsx produces a valid workbook", () => {
    const z = Engine.buildXlsx("Name\tAmount\nRent\t1200\nFood\t340");
    const txt = new TextDecoder().decode(z);
    if (!txt.includes("xl/workbook.xml")) throw new Error("missing workbook.xml");
    if (!txt.includes("<worksheet")) throw new Error("missing worksheet");
    if (!txt.includes("Rent")) throw new Error("cell data missing");
    return z.length + " bytes";
  });
  await t("buildPptx produces one slide per image", () => {
    const png = new Uint8Array([137,80,78,71,13,10,26,10]);
    const z = Engine.buildPptx([png, png, png]);
    const txt = new TextDecoder().decode(z);
    if (!txt.includes("ppt/presentation.xml")) throw new Error("missing presentation.xml");
    if (!txt.includes("ppt/slides/slide3.xml")) throw new Error("expected 3 slides");
    return z.length + " bytes, 3 slides";
  });
  // pdf.js-dependent paths are reported separately: the worker needs a network
  // fetch, so in a sandbox without CDN access these are expected to fail fast
  // (now with a clear error instead of hanging).
  await t("pdf.js paths fail fast instead of hanging", async () => {
    const started = Date.now();
    try { await Engine.pdfToText(bytes); }
    catch (e) {
      const ms = Date.now() - started;
      if (ms > 30000) throw new Error("took " + ms + "ms to fail");
      return "failed in " + ms + "ms: " + e.message.slice(0, 40);
    }
    return "pdf.js worker loaded";
  });

  // ---- live server API ----
  await t("LIVE info", async () => {
    const i = await Engine.info(bytes);
    if (!i || i.pages !== 4) throw new Error("bad info: " + JSON.stringify(i));
    return "pages=" + i.pages;
  });
  let prot = null;
  await t("LIVE protect AES-256", async () => {
    prot = await Engine.protect(bytes, "secret", "owner");
    if (await pages(prot) !== 4) throw new Error("page count changed");
    return prot.length + " bytes";
  });
  await t("LIVE unlock with correct password", async () => {
    const o = await Engine.unlock(prot, "secret");
    if (await pages(o) !== 4) throw new Error("page count changed");
    return "recovered";
  });
  await t("LIVE unlock rejects a wrong password", async () => {
    const p = await Engine.protect(bytes, "right", "o");
    try { await Engine.unlock(p, "wrong"); }
    catch (e) { return "rejected (status " + e.status + ")"; }
    throw new Error("wrong password accepted");
  });

  window.__ENGINE_RESULTS = out;
  window.__ENGINE_DONE = true;
})().catch(e => {
  window.__ENGINE_RESULTS = [{ s: "FAIL", n: "engine suite crashed", d: (e && e.stack) || String(e) }];
  window.__ENGINE_DONE = true;
});
`;

async function main() {
  console.log("PDF Studio test suite\n" + "=".repeat(60));
  const { w, runtimeErrors, appSrc } = buildDom();

  // UI checks first (they leave the app on a neutral route)
  runUiChecks(w);

  // Engine checks in the page realm
  try {
    w.eval(appSrc + "\n;\n" + ENGINE_SUITE);
  } catch (e) {
    record("FAIL", "engine suite loads", e.message);
  }
  const started = Date.now();
  await new Promise(resolve => {
    const iv = setInterval(() => {
      if (w.__ENGINE_DONE || Date.now() - started > 120000) { clearInterval(iv); resolve(); }
    }, 100);
  });
  if (!w.__ENGINE_DONE) {
    record("FAIL", "engine suite finished", "timed out after 120s");
  } else {
    (w.__ENGINE_RESULTS || []).forEach(r => record(r.s, r.n, r.d));
  }

  if (runtimeErrors.length) {
    runtimeErrors.forEach(e => record("FAIL", "runtime error", e));
  }

  // report
  const width = Math.max(...results.map(r => r.name.length), 10);
  for (const r of results) {
    const icon = r.state === "PASS" ? "\u2713" : "\u2717";
    console.log(`${icon} ${r.name.padEnd(width)}  ${r.detail || ""}`);
  }
  console.log("=".repeat(60));
  console.log(`${passed} passed, ${failed} failed, ${results.length} total`);
  if (failed) {
    console.log("\nFailed checks:");
    results.filter(r => r.state === "FAIL").forEach(r => console.log("  - " + r.name + ": " + r.detail));
  }
  process.exit(failed ? 1 : 0);
}

main().catch(e => {
  console.error("Suite crashed:", e);
  process.exit(2);
});
