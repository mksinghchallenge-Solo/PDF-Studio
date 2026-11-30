/* PDF Studio — application (router, views, tools, viewer) */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view");
  const hiddenFile = $("#hiddenFile");

  /* ---------- state ---------- */
  const S = {
    route: "home", tool: null,
    files: [], result: null,
    pdf: null, page: 1, zoom: 1.4, pageW: 0, pageH: 0,
    annotations: [], sig: null, sigPlacement: null,
    pages: null, processing: false,
  };

  const TOOLS = {
    merge:       { icon: "🔀", color: "tc-1", accept: ".pdf", multiple: true,  minFiles: 2, hint: "hintMerge" },
    split:       { icon: "✂️", color: "tc-3", accept: ".pdf", multiple: false, hint: "hintSplit" },
    pages:       { icon: "📑", color: "tc-5", accept: ".pdf", multiple: false, viewer: "pages", hint: "hintPages" },
    compress:    { icon: "🗜️", color: "tc-7", accept: ".pdf", multiple: false, hint: "hintCompress" },
    rotate:      { icon: "🔄", color: "tc-1", accept: ".pdf", multiple: false, hint: "hintRotate" },
    edit:        { icon: "✏️", color: "tc-3", accept: ".pdf", multiple: false, viewer: "edit", hint: "hintEdit" },
    sign:        { icon: "✍️", color: "tc-5", accept: ".pdf", multiple: false, viewer: "sign", hint: "hintSign" },
    watermark:   { icon: "💧", color: "tc-7", accept: ".pdf", multiple: false, hint: "hintWatermark" },
    pagenumbers: { icon: "🔢", color: "tc-1", accept: ".pdf", multiple: false, hint: "hintPageNumbers" },
    pdftojpg:    { icon: "🖼️", color: "tc-3", accept: ".pdf", multiple: false, hint: "hintPdfToJpg" },
    pdftotext:   { icon: "📝", color: "tc-5", accept: ".pdf", multiple: false, hint: "hintPdfToText" },
    jpg2pdf:     { icon: "🖼️", color: "tc-7", accept: ".png,.jpg,.jpeg,.webp", multiple: true, minFiles: 1, hint: "hintJpgToPdf" },
    text2pdf:    { icon: "📄", color: "tc-1", accept: ".txt,.md", multiple: false, hint: "hintTextToPdf" },
    ocr:         { icon: "🔎", color: "tc-3", accept: ".pdf", multiple: false, hint: "hintOcr" },
    protect:     { icon: "🔒", color: "tc-5", accept: ".pdf", multiple: false, hint: "hintProtect" },
    unlock:      { icon: "🔓", color: "tc-7", accept: ".pdf", multiple: false, hint: "hintUnlock" },
    info:        { icon: "ℹ️", color: "tc-1", accept: ".pdf", multiple: false, hint: "hintInfo" },
    pdf2png:     { icon: "🖼️", color: "tc-1", accept: ".pdf", multiple: false, hint: "hintPdfToPng" },
    pdf2word:    { icon: "📘", color: "tc-3", accept: ".pdf", multiple: false, hint: "hintPdfToWord" },
    pdf2excel:   { icon: "📗", color: "tc-5", accept: ".pdf", multiple: false, hint: "hintPdfToExcel" },
    pdf2ppt:     { icon: "📙", color: "tc-7", accept: ".pdf", multiple: false, hint: "hintPdfToPpt" },
    deletepages: { icon: "🗑️", color: "tc-1", accept: ".pdf", multiple: false, hint: "hintDeletePages" },
    nup:         { icon: "🖨️", color: "tc-3", accept: ".pdf", multiple: false, hint: "hintNUp" },
    metadata:    { icon: "🏷️", color: "tc-5", accept: ".pdf", multiple: false, hint: "hintMetadata" },
    grayscale:   { icon: "🌗", color: "tc-7", accept: ".pdf", multiple: false, hint: "hintGrayscale" },
  };
  const TOOL_ORDER = ["merge","split","pages","compress","rotate","deletepages","nup","grayscale","edit","sign","watermark","pagenumbers","metadata","pdftojpg","pdf2png","pdftotext","pdf2word","pdf2excel","pdf2ppt","jpg2pdf","text2pdf","ocr","protect","unlock","info"];

  /* ---------- toast & modal ---------- */
  function toast(msg, type = "ok") {
    const el = document.createElement("div");
    el.className = "toast " + type;
    el.textContent = msg;
    $("#toastWrap").appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 300); }, 3400);
  }
  function showModal({ title, sub, actions }) {
    const wrap = $("#modalWrap");
    wrap.innerHTML = '<div class="modal-bg"><div class="modal"><h2></h2><p class="modal-sub"></p><div class="modal-actions"></div></div></div>';
    wrap.querySelector("h2").textContent = title;
    wrap.querySelector(".modal-sub").textContent = sub || "";
    const act = wrap.querySelector(".modal-actions");
    (actions || [{ label: "OK" }]).forEach(a => {
      const b = document.createElement("button");
      b.className = "btn " + (a.cls || "btn-ghost");
      b.textContent = a.label;
      b.onclick = () => { closeModal(); a.onClick && a.onClick(); };
      act.appendChild(b);
    });
    wrap.querySelector(".modal-bg").addEventListener("click", e => {
      if (e.target.classList.contains("modal-bg")) closeModal();
    });
  }
  function closeModal() { $("#modalWrap").innerHTML = ""; }

  /* ---------- history & settings ---------- */
  const getHistory = () => { try { return JSON.parse(localStorage.getItem("pdfstudio_history") || "[]"); } catch (_) { return []; } };
  function addHistory(name, tool, size) {
    const h = getHistory();
    h.unshift({ name, tool, size, ts: Date.now() });
    localStorage.setItem("pdfstudio_history", JSON.stringify(h.slice(0, 50)));
  }
  const getSettings = () => { try { return Object.assign({ quality: "med" }, JSON.parse(localStorage.getItem("pdfstudio_settings") || "{}")); } catch (_) { return { quality: "med" }; } };

  /* ---------- app identity ---------- */
  const APP_VERSION = "1.1.0";
  const DEV_NAME = "Manish Kumar Singh";
  const DEV_EMAIL = "manishkumars264@gmail.com";

  function diagnostics() {
    const ua = navigator.userAgent || "";
    const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) && !/Chrome/.test(ua) ? "Safari"
      : /Firefox\//.test(ua) ? "Firefox" : "Unknown";
    const parts = [
      "PDF Studio v" + APP_VERSION,
      "Language: " + (getLang ? getLang() : "en"),
      "Theme: " + (document.documentElement.dataset.theme || "light"),
      "Browser: " + browser,
      "Screen: " + (window.screen ? window.screen.width + "x" + window.screen.height : "?"),
      "Libraries: pdf-lib " + (window.PDFLib ? "ok" : "MISSING") +
        ", pdf.js " + (window.pdfjsLib ? "ok" : "MISSING") +
        ", jsPDF " + (window.jspdf ? "ok" : "MISSING"),
    ];
    if (S.route === "tool") parts.push("Tool: " + S.tool);
    if (S.files && S.files.length) {
      parts.push("Files: " + S.files.length + " (" + S.files.map(f => Engine.fmtBytes(f.size)).join(", ") + ")");
    }
    return parts.join(" | ");
  }

  /* ---------- bug report ---------- */
  function openBugReport() {
    const diag = diagnostics();
    const wrap = $("#modalWrap");
    wrap.innerHTML = `
      <div class="modal-bg">
        <div class="modal" role="dialog" aria-modal="true">
          <button class="modal-close" id="bugClose" aria-label="Close">✕</button>
          <h2>🐞 ${t("reportTitle")}</h2>
          <p class="modal-sub">${t("reportSub")}</p>
          <div class="bug-field">
            <label for="bugWhat">${t("bugWhat")}</label>
            <textarea id="bugWhat" rows="4" placeholder="${t("bugWhatPh")}"></textarea>
          </div>
          <div class="bug-field">
            <label for="bugSteps">${t("bugSteps")}</label>
            <textarea id="bugSteps" rows="4" placeholder="${t("bugStepsPh")}"></textarea>
          </div>
          <div class="bug-field">
            <label for="bugEmail">${t("bugEmail")}</label>
            <input type="email" id="bugEmail" placeholder="${t("bugEmailPh")}">
          </div>
          <details class="bug-field">
            <summary style="font-size:12.5px;font-weight:700;cursor:pointer">${t("bugDiagnostics")}</summary>
            <div class="bug-diag" style="margin-top:8px">${escapeHtml(diag)}</div>
          </details>
          <div class="modal-actions">
            <button class="btn btn-primary" id="bugSend">✉ ${t("bugSend")}</button>
            <button class="btn btn-ghost" id="bugCopyBtn">📋 ${t("bugCopy")}</button>
          </div>
          <p class="bug-alt">${t("bugVia")} <a href="mailto:${DEV_EMAIL}">${DEV_EMAIL}</a></p>
        </div>
      </div>`;
    const close = () => closeModal();
    $("#bugClose").addEventListener("click", close);
    wrap.querySelector(".modal-bg").addEventListener("click", e => {
      if (e.target.classList.contains("modal-bg")) close();
    });
    $("#bugWhat").focus();

    const body = () => ({
      what: $("#bugWhat").value.trim(),
      steps: $("#bugSteps").value.trim(),
      email: $("#bugEmail").value.trim(),
    });
    const asText = b => [
      t("bugWhat") + ": " + b.what,
      b.steps ? "\n" + t("bugSteps") + ":\n" + b.steps : "",
      b.email ? "\nFrom: " + b.email : "",
      "\n---\n" + diag,
    ].join("");

    $("#bugCopyBtn").addEventListener("click", async () => {
      const b = body();
      if (!b.what) return toast(t("bugNeedDesc"), "err");
      try { await navigator.clipboard.writeText(asText(b)); toast(t("bugCopied")); }
      catch (_) { toast(t("toastError"), "err"); }
    });

    $("#bugSend").addEventListener("click", () => {
      const b = body();
      if (!b.what) return toast(t("bugNeedDesc"), "err");
      const subject = "[PDF Studio Bug] " + b.what.slice(0, 70);
      const href = "mailto:" + DEV_EMAIL +
        "?subject=" + encodeURIComponent(subject) +
        "&body=" + encodeURIComponent(asText(b));
      window.location.href = href;
      setTimeout(() => toast(t("bugVia") + " " + DEV_EMAIL), 600);
    });
  }

  const saveSettings = s => localStorage.setItem("pdfstudio_settings", JSON.stringify(s));

  /* ---------- theme ---------- */
  function setTheme(th) {
    document.documentElement.dataset.theme = th;
    localStorage.setItem("pdfstudio_theme", th);
    $("#themeToggle").textContent = th === "dark" ? "☀️" : "🌙";
  }
  function initTheme() {
    let th = localStorage.getItem("pdfstudio_theme");
    if (!th) th = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    setTheme(th);
  }

  /* ---------- router ---------- */
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, "");
    const parts = h.split("/").filter(Boolean);
    if (parts[0] === "tool" && TOOLS[parts[1]]) return { name: "tool", tool: parts[1] };
    if (parts[0] === "history") return { name: "history" };
    if (parts[0] === "settings") return { name: "settings" };
    return { name: "home" };
  }
  const go = r => { location.hash = "#/" + r; };
  function syncNav() {
    $$(".nav-item").forEach(b => {
      const r = b.dataset.route || "";
      const active =
        (S.route === "home" && r === "home") ||
        (S.route === "tool" && r === "tool:" + S.tool) ||
        (S.route === S.name && r === S.route);
      b.classList.toggle("active", active);
    });
  }
  function render() {
    const r = parseRoute();
    S.route = r.name; S.tool = r.tool || null;
    if (r.name !== "tool") { S.files = []; S.result = null; S.pdf = null; S.annotations = []; S.sig = null; S.sigPlacement = null; S.pages = null; }
    syncNav();
    $("#sidebar").classList.remove("open");
    if (r.name === "home") renderHome();
    else if (r.name === "tool") renderTool(r.tool);
    else if (r.name === "history") renderHistory();
    else if (r.name === "settings") renderSettings();
    window.scrollTo({ top: 0 });
  }
  window.addEventListener("hashchange", render);

  /* ---------- home ---------- */
  function renderHome() {
    const cards = TOOL_ORDER.map(id => {
      const tool = TOOLS[id];
      return `<button class="tool-card" data-tool="${id}" data-search="${(t("tool_" + id) + " " + t("desc_" + id)).toLowerCase()}">
        <div class="tc-ico ${tool.color}">${tool.icon}</div>
        <h3>${t("tool_" + id)}</h3><p>${t("desc_" + id)}</p></button>`;
    }).join("");
    view.innerHTML = `
      <div class="hero">
        <span class="hero-badge">${t("heroBadge")}</span>
        <h1>${t("heroTitle1")} <span class="grad-text">${t("heroTitle2")}</span></h1>
        <p>${t("heroSub")}</p>
        <div class="hero-stats">
          <span>🔐 <b>${t("statPrivate")}</b></span>
          <span>🌍 <b>${t("statLangs")}</b></span>
          <span>🧰 <b>${t("statTools")}</b></span>
        </div>
      </div>
      <h2 class="section-title">${t("sectionTools")}</h2>
      <p class="section-sub">${t("sectionToolsSub")}</p>
      <div class="tool-grid" id="toolGrid">${cards}</div>
      <div class="empty-state" id="noResults" style="display:none">
        <div class="es-ico">🔍</div><p>${t("noResults")}</p>
      </div>
      <p class="footer-note">${t("footerNote")}</p>
      <footer class="app-footer">
        <div class="af-line">
          ${t("devLabel")}: <a href="mailto:${DEV_EMAIL}">${DEV_NAME}</a> ·
          <a href="mailto:${DEV_EMAIL}">${DEV_EMAIL}</a>
        </div>
        <div class="af-actions">
          <button class="btn btn-ghost btn-sm" id="footerBug">🐞 ${t("reportBug")}</button>
          <button class="btn btn-ghost btn-sm" id="footerShare">🔗 ${t("shareApp")}</button>
          <span class="badge badge-ok">v${APP_VERSION}</span>
        </div>
      </footer>`;
    $$(".tool-card", view).forEach(c => c.addEventListener("click", () => go("tool/" + c.dataset.tool)));
    const fb = $("#footerBug");
    if (fb) fb.addEventListener("click", openBugReport);
    const fs2 = $("#footerShare");
    if (fs2) fs2.addEventListener("click", async () => {
      try {
        if (navigator.share) { await navigator.share({ title: "PDF Studio", url: location.href }); return; }
        await navigator.clipboard.writeText(location.href);
        toast(t("linkCopied"));
      } catch (_) { /* user cancelled share */ }
    });
    applySearch($("#globalSearch").value || "");
  }

  function applySearch(q) {
    const grid = $("#toolGrid");
    if (!grid) return;
    q = (q || "").trim().toLowerCase();
    let visible = 0;
    $$(".tool-card", grid).forEach(c => {
      const show = !q || c.dataset.search.includes(q);
      c.style.display = show ? "" : "none";
      if (show) visible++;
    });
    const nr = $("#noResults");
    if (nr) nr.style.display = visible ? "none" : "";
  }

  /* ---------- generic tool workspace ---------- */
  function renderTool(id) {
    const tool = TOOLS[id];
    const formats = id === "jpg2pdf" ? t("formatsImg") : id === "text2pdf" ? t("formatsTxt") : t("formatsPdf");
    view.innerHTML = `
      <div class="tool-head">
        <button class="back-link" id="backBtn">${t("backHome")}</button>
        <div class="tc-ico ${tool.color}">${tool.icon}</div>
        <div><h2>${t("tool_" + id)}</h2><p>${t("desc_" + id)}</p></div>
      </div>
      <div class="workspace">
        <div>
          <div class="panel">
            <h3><span class="step">1</span> ${t("stepFiles")}</h3>
            <div class="dropzone" id="dropzone">
              <div class="dz-ico">📁</div>
              <h3>${t("dropTitle")}</h3>
              <p>${t("dropSub")}${tool.multiple ? " · " + t("dropMulti") : ""}</p>
              <button class="btn btn-primary btn-sm" id="browseBtn">${t("browse")}</button>
              <div class="dz-formats">${formats}</div>
            </div>
            <div class="file-list" id="fileList"></div>
          </div>
          <div id="viewerSlot" style="margin-top:18px"></div>
          <div class="panel result-box" id="resultBox"></div>
        </div>
        <div>
          <div class="panel">
            <h3><span class="step">2</span> ${t("optionsTitle")}</h3>
            <div id="options"></div>
            <button class="btn btn-primary btn-block" id="processBtn">${t("process")}</button>
            <div class="progress-wrap" id="progressWrap">
              <div class="progress-label" id="progressLabel"></div>
              <div class="progress-bar"><div class="progress-fill" id="progressFill"></div></div>
            </div>
          </div>
        </div>
      </div>`;
    $("#backBtn").addEventListener("click", () => go(""));
    $("#browseBtn").addEventListener("click", e => { e.stopPropagation(); pickFiles(tool); });
    const dz = $("#dropzone");
    dz.addEventListener("click", () => pickFiles(tool));
    dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("drag"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
    dz.addEventListener("drop", e => {
      e.preventDefault(); dz.classList.remove("drag");
      if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });
    $("#processBtn").addEventListener("click", processTool);
    renderOptions(id);
    renderFileList();
  }

  function pickFiles(tool) {
    hiddenFile.accept = tool.accept;
    hiddenFile.multiple = !!tool.multiple;
    hiddenFile.value = "";
    hiddenFile.click();
  }

  async function addFiles(fileList) {
    for (const f of fileList) {
      if (S.files.some(x => x.name === f.name && x.size === f.size)) continue;
      const data = await Engine.readFile(f);
      S.files.push({ name: f.name, size: f.size, type: f.type, data });
    }
    renderFileList();
    toast(t("toastAdded"));
    const tool = TOOLS[S.tool];
    if (tool && tool.viewer && S.files.length) initViewer();
  }

  function fileIcon(f) {
    if (f.type && f.type.includes("image")) return "🖼️";
    if (f.name.match(/\.(txt|md)$/i)) return "📝";
    return "📄";
  }
  function renderFileList() {
    const list = $("#fileList");
    if (!list) return;
    const tool = TOOLS[S.tool];
    if (!S.files.length) { list.innerHTML = ""; return; }
    const multi = tool && tool.multiple;
    list.innerHTML = S.files.map((f, i) => `
      <div class="file-item">
        <span class="fi-ico">${fileIcon(f)}</span>
        <div class="fi-meta"><div class="fi-name">${escapeHtml(f.name)}</div>
        <div class="fi-sub">${Engine.fmtBytes(f.size)}</div></div>
        <div class="fi-actions">
          ${multi && S.files.length > 1 ? `<button class="mini-btn" data-act="up" data-i="${i}" title="↑">↑</button>
          <button class="mini-btn" data-act="down" data-i="${i}" title="↓">↓</button>` : ""}
          <button class="mini-btn" data-act="rm" data-i="${i}" title="${t("removeFile")}">✕</button>
        </div>
      </div>`).join("") +
      `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
        <span style="font-size:12.5px;color:var(--ink2)">${t("filesSelected", { n: S.files.length })}</span>
        <button class="btn btn-ghost btn-sm" id="clearFiles">${t("clearAll")}</button>
      </div>`;
    $$("[data-act]", list).forEach(b => b.addEventListener("click", () => {
      const i = +b.dataset.i, act = b.dataset.act;
      if (act === "rm") S.files.splice(i, 1);
      if (act === "up" && i > 0) [S.files[i - 1], S.files[i]] = [S.files[i], S.files[i - 1]];
      if (act === "down" && i < S.files.length - 1) [S.files[i + 1], S.files[i]] = [S.files[i], S.files[i + 1]];
      renderFileList();
    }));
    const cf = $("#clearFiles");
    if (cf) cf.addEventListener("click", () => { S.files = []; S.pdf = null; S.pages = null; S.annotations = []; S.sigPlacement = null; renderFileList(); const vs = $("#viewerSlot"); if (vs) vs.innerHTML = ""; });
  }
  const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- options per tool ---------- */
  function posOptions(sel) {
    const P = [["TL","posTL"],["TC","posTC"],["TR","posTR"],["ML","posML"],["C","posC"],["MR","posMR"],["BL","posBL"],["BC","posBC"],["BR","posBR"]];
    return P.map(([v, k]) => `<option value="${v}" ${v === sel ? "selected" : ""}>${t(k)}</option>`).join("");
  }
  function renderOptions(id) {
    const el = $("#options");
    if (!el) return;
    const settings = getSettings();
    const hint = `<p class="hint" style="font-size:12.5px;color:var(--ink2);margin-bottom:14px">${t(TOOLS[id].hint)}</p>`;
    let html = hint;
    switch (id) {
      case "split":
        html += `<div class="field"><label>${t("optRange")}</label>
          <input type="text" id="optRange" placeholder="${t("optRangePh")}">
          <div class="hint">${t("hintRange")}</div></div>`;
        break;
      case "compress":
        html += `<div class="field"><label>${t("optQuality")}</label>
          <select id="optQuality">
            <option value="low" ${settings.quality === "low" ? "selected" : ""}>${t("qualityLow")}</option>
            <option value="med" ${settings.quality === "med" ? "selected" : ""}>${t("qualityMed")}</option>
            <option value="high" ${settings.quality === "high" ? "selected" : ""}>${t("qualityHigh")}</option>
          </select></div>`;
        break;
      case "rotate":
        html += `<div class="field"><label>${t("optRotateDeg")}</label>
          <select id="optRotateDeg"><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></div>`;
        break;
      case "watermark":
        html += `<div class="field"><label>${t("optWatermarkText")}</label>
          <input type="text" id="optWmText" value="CONFIDENTIAL"></div>
          <div class="field"><label>${t("optOpacity")} — <span id="optOpacityVal">25%</span></label>
          <input type="range" id="optOpacity" min="5" max="80" value="25"></div>
          <div class="field"><label>${t("optFontSize")} — <span id="optSizeVal">48</span></label>
          <input type="range" id="optSize" min="18" max="110" value="48"></div>
          <div class="field"><label>${t("optColor")}</label>
          <input type="color" id="optColor" value="#94a3b8"></div>`;
        break;
      case "pagenumbers":
        html += `<div class="field"><label>${t("optPosition")}</label>
          <select id="optPos">${posOptions("BC")}</select></div>
          <div class="field"><label>${t("optPageNumFormat")}</label>
          <select id="optFmt"><option value="simple">${t("fmtSimple")}</option><option value="of">${t("fmtOf")}</option></select></div>`;
        break;
      case "pdftojpg":
        html += `<div class="field"><label>${t("optScale")}</label>
          <select id="optScale">
            <option value="1">1x — 72 DPI</option><option value="1.5">1.5x — 108 DPI</option>
            <option value="2" selected>2x — 144 DPI</option><option value="3">3x — 216 DPI</option>
          </select></div>`;
        break;
      case "text2pdf":
        html += `<div class="field"><label>${t("optTextInput")}</label>
          <textarea id="optText" rows="8" placeholder="${t("optTextPh")}"></textarea></div>
          <div class="field"><label>${t("optFontSize")}</label>
          <input type="number" id="optFontSize" value="12" min="8" max="24"></div>
          <div class="field"><label>${t("optPageFormat")}</label>
          <select id="optFormat"><option value="a4">A4</option><option value="letter">Letter</option></select></div>`;
        break;
      case "ocr":
        html += `<div class="field"><label>${t("optOcrLang")}</label>
          <select id="optOcrLang">${LANGS.map(l => `<option value="${l.code}" ${l.code === getLang() ? "selected" : ""}>${l.native}</option>`).join("")}</select></div>`;
        break;
      case "protect":
        html += `<div class="field"><label>${t("optUserPassword")}</label>
          <input type="password" id="optUserPw" autocomplete="new-password"></div>
          <div class="field"><label>${t("optOwnerPassword")}</label>
          <input type="password" id="optOwnerPw" autocomplete="new-password"></div>`;
        break;
      case "unlock":
        html += `<div class="field"><label>${t("optCurrentPassword")}</label>
          <input type="password" id="optCurPw" autocomplete="current-password"></div>`;
        break;
      case "edit":
        html += `<div class="field"><label>${t("editAddText")}</label>
          <input type="text" id="optEditText" placeholder="${t("editTextPh")}"></div>
          <div class="field"><label>${t("optFontSize")} — <span id="optSizeVal">16</span></label>
          <input type="range" id="optSize" min="8" max="60" value="16"></div>
          <div class="field"><label>${t("optColor")}</label>
          <input type="color" id="optColor" value="#111827"></div>
          <p class="hint" style="font-size:12.5px;color:var(--ink2)">${t("hintEdit")}</p>
          <div id="annList"></div>`;
        break;
      case "sign":
        html += `<div class="field"><label>${t("sigTitle")}</label>
          <div class="tabs">
            <button class="tab active" id="tabDraw">${t("sigDraw")}</button>
            <button class="tab" id="tabType">${t("sigType")}</button>
          </div>
          <div id="sigDrawPane">
            <div class="sig-pad"><canvas id="sigCanvas"></canvas></div>
            <div style="display:flex;gap:8px;margin-top:10px">
              <button class="btn btn-ghost btn-sm" id="sigClear">${t("sigClear")}</button>
              <button class="btn btn-primary btn-sm" id="sigUse">${t("sigDraw")} ✓</button>
            </div>
          </div>
          <div id="sigTypePane" style="display:none">
            <input type="text" id="sigName" placeholder="${t("sigNamePh")}" style="width:100%;padding:11px 13px;border:1.5px solid var(--line2);border-radius:10px;background:var(--card2);color:var(--ink);font-size:14px">
            <div class="sig-fonts"><button class="sig-font active" id="sigPreview">Your Name</button></div>
            <div style="margin-top:10px"><button class="btn btn-primary btn-sm" id="sigUseType">${t("sigType")} ✓</button></div>
          </div>
          <p class="hint" style="font-size:12.5px;color:var(--ink2);margin-top:10px">${t("hintSign")}</p>
          <div id="sigPreviewBox" style="margin-top:10px"></div></div>`;
        break;
      case "pages":
        html += `<p class="hint" style="font-size:12.5px;color:var(--ink2)">${t("hintPages")}</p><div id="pagesInfo"></div>`;
        break;
      case "deletepages":
        html += `<div class="field"><label>${t("optDeletePages")}</label>
          <input type="text" id="optDelRange" placeholder="${t("optRangePh")}">
          <div class="hint">${t("hintRange")}</div></div>`;
        break;
      case "nup":
        html += `<div class="field"><label>${t("optLayout")}</label>
          <select id="optNUp">
            <option value="2x1">2 ${t("optPerSheet")} (2×1)</option>
            <option value="1x2">2 ${t("optPerSheet")} (1×2)</option>
            <option value="2x2">4 ${t("optPerSheet")} (2×2)</option>
            <option value="3x2">6 ${t("optPerSheet")} (3×2)</option>
            <option value="4x2">8 ${t("optPerSheet")} (4×2)</option>
          </select></div>`;
        break;
      case "metadata":
        html += `<div class="field"><label>${t("metaTitle")}</label><input type="text" id="metaTitle"></div>
          <div class="field"><label>${t("metaAuthor")}</label><input type="text" id="metaAuthor"></div>
          <div class="field"><label>${t("metaSubject")}</label><input type="text" id="metaSubject"></div>
          <div class="field"><label>${t("metaKeywords")}</label><input type="text" id="metaKeywords" placeholder="pdf, report"></div>
          <button class="btn btn-ghost btn-block btn-sm" id="metaLoad">${t("metaLoad")}</button>`;
        break;
      case "grayscale":
        html += `<div class="field"><label>${t("optQuality")}</label>
          <select id="optGrayQ">
            <option value="1.2">${t("qualityLow")}</option>
            <option value="1.8" selected>${t("qualityMed")}</option>
            <option value="2.6">${t("qualityHigh")}</option>
          </select>
          <div class="hint">${t("hintGrayscale")}</div></div>`;
        break;
      case "pdf2word": case "pdf2excel": case "pdf2ppt":
        html += `<p class="hint" style="font-size:12.5px;color:var(--ink2)">${t("hintOfficeExport")}</p>`;
        break;
    }
    el.innerHTML = html;
    bindOptions(id);
  }

  function bindOptions(id) {
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };
    on("#optOpacity", "input", e => $("#optOpacityVal").textContent = e.target.value + "%");
    on("#optSize", "input", e => { const v = $("#optSizeVal"); if (v) v.textContent = e.target.value; });
    if (id === "sign") bindSignature();
    if (id === "metadata") {
      const ml = $("#metaLoad");
      if (ml) ml.addEventListener("click", async () => {
        if (!S.files.length) return toast(t("toastNeedFile"), "err");
        try {
          const m = await Engine.metadata(S.files[0].data);
          $("#metaTitle").value = m.title || "";
          $("#metaAuthor").value = m.author || "";
          $("#metaSubject").value = m.subject || "";
          $("#metaKeywords").value = Array.isArray(m.keywords) ? m.keywords.join(", ") : (m.keywords || "");
          toast(t("toastDone"));
        } catch (e) { toast(e.message || t("toastError"), "err"); }
      });
    }
  }

  /* ---------- progress ---------- */
  function setProgress(pct, label) {
    const w = $("#progressWrap");
    if (!w) return;
    w.style.display = "block";
    $("#progressFill").style.width = Math.round(pct) + "%";
    if (label) $("#progressLabel").textContent = label;
  }
  function hideProgress() { const w = $("#progressWrap"); if (w) w.style.display = "none"; }
  function setProcessing(on) {
    S.processing = on;
    const b = $("#processBtn");
    if (b) { b.disabled = on; b.textContent = on ? t("processing") : t("process"); }
    if (!on) hideProgress();
  }

  /* ---------- process ---------- */
  async function processTool() {
    const id = S.tool;
    if (S.processing) return;
    if (id !== "text2pdf" && !S.files.length) return toast(t("toastNeedFile"), "err");
    const tool = TOOLS[id];
    if (tool.minFiles && S.files.length < tool.minFiles) return toast(t("toastNeed2Files"), "err");
    if (id === "protect") {
      const u = $("#optUserPw").value, o = $("#optOwnerPw").value;
      if (!u && !o) return toast(t("toastNeedPassword"), "err");
    }
    if (id === "edit" && !S.annotations.length) return toast(t("toastNeedAnnotation"), "err");
    if (id === "sign" && (!S.sig || !S.sigPlacement)) return toast(t("toastNeedSignature"), "err");
    if (id === "pages" && (!S.pages || !S.pages.order.length)) return toast(t("toastNeedPage"), "err");
    if (id === "text2pdf") {
      const txt = $("#optText").value.trim();
      if (!txt && !S.files.length) return toast(t("toastNeedFile"), "err");
    }
    setProcessing(true);
    setProgress(5, t("processing"));
    try {
      const result = await runTool(id);
      showResult(result);
      const origSize = S.files.reduce((a, f) => a + f.size, 0);
      addHistory(result.name || (S.files[0] ? S.files[0].name : "document"), id, result.size || origSize);
      toast(t("toastDone"));
    } catch (e) {
      console.error(e);
      const msg = /encrypt|password/i.test(e.message || "") ? t("toastEncrypted") : (e.message || t("toastError"));
      toast(msg, "err");
    } finally {
      setProcessing(false);
    }
  }

  async function runTool(id) {
    const f = S.files[0];
    const base = f ? Engine.stripExt(f.name) : "document";
    const origSize = S.files.reduce((a, x) => a + x.size, 0);
    switch (id) {
      case "merge": {
        const data = await Engine.merge(S.files);
        return { kind: "pdf", name: "merged.pdf", data, origSize };
      }
      case "split": {
        const ranges = Engine.parseRanges($("#optRange").value, (await Engine.getPdfJs(f.data)).numPages);
        const parts = await Engine.split(f.data, ranges);
        // Prefix each part with the source name so downloads are identifiable.
        parts.forEach(p => { p.name = base + "-" + p.name; });
        return { kind: "multi", name: base + "-split", items: parts, origSize };
      }
      case "compress": {
        const data = await Engine.compress(f.data, $("#optQuality").value);
        return { kind: "pdf", name: base + "-compressed.pdf", data, origSize };
      }
      case "rotate": {
        const data = await Engine.rotate(f.data, +$("#optRotateDeg").value);
        return { kind: "pdf", name: base + "-rotated.pdf", data, origSize };
      }
      case "watermark": {
        const data = await Engine.watermark(f.data, $("#optWmText").value || "CONFIDENTIAL", {
          opacity: +$("#optOpacity").value / 100, size: +$("#optSize").value, color: $("#optColor").value,
        });
        return { kind: "pdf", name: base + "-watermarked.pdf", data, origSize };
      }
      case "pagenumbers": {
        const data = await Engine.pageNumbers(f.data, { position: $("#optPos").value, format: $("#optFmt").value });
        return { kind: "pdf", name: base + "-pagenumbers.pdf", data, origSize };
      }
      case "pdftojpg": {
        const scale = +$("#optScale").value;
        const items = await Engine.pdfToImages(f.data, scale, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "multi", name: base + "-images", items, origSize };
      }
      case "pdftotext": {
        const text = await Engine.pdfToText(f.data, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "text", name: base + ".txt", text, origSize };
      }
      case "jpg2pdf": {
        const data = await Engine.imagesToPdf(S.files);
        return { kind: "pdf", name: "images.pdf", data, origSize };
      }
      case "text2pdf": {
        let text = $("#optText").value;
        if (!text.trim() && S.files.length) {
          const f0 = S.files[0];
          text = f0.file ? await f0.file.text() : new TextDecoder().decode(f0.data);
        }
        if (!text.trim()) throw new Error(t("toastNeedText"));
        const data = await Engine.textToPdf(text, { fontSize: +$("#optFontSize").value || 12, format: $("#optFormat").value });
        return { kind: "pdf", name: "text.pdf", data, origSize: text.length };
      }
      case "ocr": {
        const text = await Engine.ocr(f.data, $("#optOcrLang").value, (a, b) => setProgress(10 + 85 * a / b, t("ocrRunning") + " " + t("pageOf", { a, b })));
        return { kind: "text", name: base + "-ocr.txt", text, origSize };
      }
      case "protect": {
        const data = await Engine.protect(f.data, $("#optUserPw").value, $("#optOwnerPw").value);
        return { kind: "pdf", name: base + "-protected.pdf", data, origSize };
      }
      case "unlock": {
        const data = await Engine.unlock(f.data, $("#optCurPw").value);
        return { kind: "pdf", name: base + "-unlocked.pdf", data, origSize };
      }
      case "info": {
        const info = await Engine.info(f.data);
        return { kind: "info", name: f.name, info, origSize };
      }
      case "edit": {
        const data = await Engine.addText(f.data, S.annotations);
        return { kind: "pdf", name: base + "-edited.pdf", data, origSize };
      }
      case "sign": {
        const p = S.sigPlacement;
        const x = p.fx * S.pageW, w = p.fw * S.pageW;
        const img = new Image();
        await new Promise(res => { img.onload = res; img.src = S.sig; });
        const h = w * (img.height / img.width);
        const y = S.pageH - p.fy * S.pageH - h;
        const data = await Engine.addImage(f.data, { page: S.page - 1, x, y, width: w, height: h, dataUrl: S.sig });
        return { kind: "pdf", name: base + "-signed.pdf", data, origSize };
      }
      case "pages": {
        const data = await Engine.reorder(f.data, S.pages.order, S.pages.rotations);
        return { kind: "pdf", name: base + "-organized.pdf", data, origSize };
      }
      case "deletepages": {
        const total = (await Engine.getPdfJs(f.data)).numPages;
        const ranges = Engine.parseRanges($("#optDelRange").value, total);
        const idx = [];
        ranges.forEach(([s2, e2]) => { for (let p = s2; p <= e2; p++) idx.push(p - 1); });
        if (!idx.length) throw new Error(t("optDeletePages"));
        const data = await Engine.deletePages(f.data, idx);
        return { kind: "pdf", name: base + "-trimmed.pdf", data, origSize };
      }
      case "nup": {
        const [cols, rows] = $("#optNUp").value.split("x").map(Number);
        const data = await Engine.nUp(f.data, cols, rows);
        return { kind: "pdf", name: base + "-" + cols + "x" + rows + ".pdf", data, origSize };
      }
      case "metadata": {
        const data = await Engine.setMetadata(f.data, {
          title: $("#metaTitle").value, author: $("#metaAuthor").value,
          subject: $("#metaSubject").value,
          keywords: $("#metaKeywords").value.split(",").map(x => x.trim()).filter(Boolean),
        });
        return { kind: "pdf", name: base + "-metadata.pdf", data, origSize };
      }
      case "grayscale": {
        const data = await Engine.grayscale(f.data, +$("#optGrayQ").value);
        return { kind: "pdf", name: base + "-grayscale.pdf", data, origSize };
      }
      case "pdf2png": {
        const items = await Engine.pdfToPng(f.data, 2, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "multi", name: base + "-png", items, origSize };
      }
      case "pdf2word": {
        const data = await Engine.pdfToDocx(f.data, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "blob", name: base + ".docx", data, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", origSize };
      }
      case "pdf2excel": {
        const data = await Engine.pdfToXlsx(f.data, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "blob", name: base + ".xlsx", data, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", origSize };
      }
      case "pdf2ppt": {
        const data = await Engine.pdfToPptx(f.data, (a, b) => setProgress(10 + 85 * a / b, t("pageOf", { a, b })));
        return { kind: "blob", name: base + ".pptx", data, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", origSize };
      }
    }
    throw new Error("Unknown tool");
  }

  function showResult(result) {
    S.result = result;
    const box = $("#resultBox");
    if (!box) return;
    box.classList.add("show");
    if (result.kind === "pdf") {
      const newSize = result.data.byteLength || result.data.length;
      const pct = result.origSize ? Math.max(0, Math.round((1 - newSize / result.origSize) * 100)) : 0;
      box.innerHTML = `
        <div class="result-ico">✅</div>
        <h3>${t("doneTitle")}</h3>
        <p>${t("resultReady")}</p>
        <div style="max-width:340px;margin:0 auto 16px;text-align:start">
          <div class="kv"><b>${t("originalSize")}</b><span>${Engine.fmtBytes(result.origSize)}</span></div>
          <div class="kv"><b>${t("newSize")}</b><span>${Engine.fmtBytes(newSize)}</span></div>
          ${pct > 0 ? `<div class="kv"><b>${t("savedPct", { pct })}</b><span class="badge badge-ok">✓</span></div>` : ""}
        </div>
        <div class="result-actions">
          <button class="btn btn-primary" id="dlBtn">⬇ ${t("download")} — ${escapeHtml(result.name)}</button>
        </div>`;
      $("#dlBtn").addEventListener("click", () => Engine.download(result.data, result.name));
    } else if (result.kind === "blob") {
      const newSize = result.data.byteLength || result.data.length;
      box.innerHTML = `
        <div class="result-ico">✅</div>
        <h3>${t("doneTitle")}</h3>
        <p>${escapeHtml(result.name)} · ${Engine.fmtBytes(newSize)}</p>
        <div class="result-actions">
          <button class="btn btn-primary" id="dlBlob">⬇ ${t("download")}</button>
        </div>
        <p style="font-size:12.5px;color:var(--ink2);margin-top:10px">${t("officeExportNote")}</p>`;
      $("#dlBlob").addEventListener("click", () => Engine.download(result.data, result.name, result.mime));
    } else if (result.kind === "multi") {
      const imgs = result.items.length && !!result.items[0].blob;
      box.innerHTML = `
        <div class="result-ico">✅</div>
        <h3>${t("doneTitle")}</h3>
        <p>${result.items.length} ${imgs ? t("filesImages") : t("filesPdfs")}</p>
        <div class="result-actions">
          <button class="btn btn-primary" id="dlAll">⬇ ${t("downloadAll")} (${result.items.length})</button>
        </div>
        <p style="font-size:12.5px;color:var(--ink2);margin-top:10px">${t("downloadAllHint")}</p>`;
      $("#dlAll").addEventListener("click", async () => {
        for (const it of result.items) {
          Engine.download(it.data || it.blob, it.name, it.blob ? "image/jpeg" : "application/pdf");
          await new Promise(r => setTimeout(r, 400));
        }
      });
    } else if (result.kind === "text") {
      box.innerHTML = `
        <div class="result-ico">✅</div>
        <h3>${t("doneTitle")}</h3>
        <p>${t("resultReady")}</p>
        <textarea readonly style="width:100%;min-height:180px;padding:13px;border:1.5px solid var(--line2);border-radius:12px;background:var(--card2);color:var(--ink);font-size:13px;font-family:monospace;resize:vertical">${escapeHtml(result.text)}</textarea>
        <div class="result-actions" style="margin-top:12px">
          <button class="btn btn-ghost" id="copyBtn">📋 ${t("copyText")}</button>
          <button class="btn btn-primary" id="dlTxt">⬇ ${t("download")} — ${escapeHtml(result.name)}</button>
        </div>`;
      $("#copyBtn").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(result.text); toast(t("toastCopied")); }
        catch (_) { toast(t("toastError"), "err"); }
      });
      $("#dlTxt").addEventListener("click", () => Engine.download(new Blob([result.text], { type: "text/plain" }), result.name, "text/plain"));
    } else if (result.kind === "info") {
      const i = result.info;
      const row = (k, v) => `<div class="kv"><b>${k}</b><span>${v || "—"}</span></div>`;
      box.innerHTML = `
        <div class="result-ico">ℹ️</div>
        <h3>${t("infoTitle")}</h3>
        <p>${escapeHtml(result.name)}</p>
        <div style="max-width:420px;margin:0 auto;text-align:start">
          ${row(t("infoPages"), i.pages)}
          ${row(t("infoSize"), Engine.fmtBytes(i.size))}
          ${row(t("infoEncrypted"), i.encrypted ? `<span class="badge badge-warn">${t("yes")}</span>` : `<span class="badge badge-ok">${t("no")}</span>`)}
          ${row(t("infoDocTitle"), escapeHtml(i.title || ""))}
          ${row(t("infoAuthor"), escapeHtml(i.author || ""))}
          ${row(t("infoSubject"), escapeHtml(i.subject || ""))}
          ${row(t("infoCreator"), escapeHtml(i.creator || ""))}
          ${row(t("infoProducer"), escapeHtml(i.producer || ""))}
          ${row(t("infoCreated"), escapeHtml(i.created || ""))}
          ${row(t("infoModified"), escapeHtml(i.modified || ""))}
        </div>`;
    }
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------- viewer (edit / sign) ---------- */
  async function initViewer() {
    const slot = $("#viewerSlot");
    if (!slot || !S.files.length) return;
    const kind = TOOLS[S.tool].viewer;
    if (kind === "pages") return initPagesOrganizer();
    try {
      S.pdf = await Engine.getPdfJs(S.files[0].data);
    } catch (e) {
      toast(/encrypt|password/i.test(e.message || "") ? t("toastEncrypted") : t("toastError"), "err");
      return;
    }
    S.page = 1; S.zoom = 1.4;
    slot.innerHTML = `
      <div class="viewer-wrap">
        <div class="viewer-toolbar">
          <span class="vt-title">${escapeHtml(S.files[0].name)}</span>
          <button class="icon-btn" id="vPrev" title="${t("viewerPrev")}">‹</button>
          <span id="vLabel" style="color:#fff;font-size:13px;font-weight:600"></span>
          <button class="icon-btn" id="vNext" title="${t("viewerNext")}">›</button>
          <button class="icon-btn" id="vZoomOut" title="${t("viewerZoomOut")}">−</button>
          <button class="icon-btn" id="vZoomIn" title="${t("viewerZoomIn")}">+</button>
        </div>
        <div class="viewer-body">
          <div class="viewer-thumbs" id="vThumbs"></div>
          <div class="viewer-canvas-area" id="vArea">
            <div class="sign-stage" id="vStage"><canvas id="vCanvas"></canvas></div>
          </div>
        </div>
      </div>`;
    $("#vPrev").addEventListener("click", () => gotoPage(S.page - 1));
    $("#vNext").addEventListener("click", () => gotoPage(S.page + 1));
    $("#vZoomIn").addEventListener("click", () => { S.zoom = Math.min(3, S.zoom + 0.25); renderPage(); });
    $("#vZoomOut").addEventListener("click", () => { S.zoom = Math.max(0.5, S.zoom - 0.25); renderPage(); });
    $("#vStage").addEventListener("click", onStageClick);
    buildThumbs();
    renderPage();
  }

  async function buildThumbs() {
    const wrap = $("#vThumbs");
    if (!wrap || !S.pdf) return;
    wrap.innerHTML = "";
    for (let i = 1; i <= S.pdf.numPages; i++) {
      const c = await Engine.renderPage(S.pdf, i, 0.22);
      c.dataset.page = i;
      c.addEventListener("click", () => gotoPage(i));
      wrap.appendChild(c);
    }
    markActiveThumb();
  }
  function markActiveThumb() {
    $$("#vThumbs canvas").forEach(c => c.classList.toggle("active", +c.dataset.page === S.page));
  }
  function gotoPage(n) {
    if (!S.pdf) return;
    S.page = Math.min(S.pdf.numPages, Math.max(1, n));
    renderPage();
  }
  async function renderPage() {
    if (!S.pdf) return;
    const page = await S.pdf.getPage(S.page);
    const vp1 = page.getViewport({ scale: 1 });
    S.pageW = vp1.width; S.pageH = vp1.height;
    const canvas = await Engine.renderPage(S.pdf, S.page, S.zoom);
    const el = $("#vCanvas");
    if (!el) return;
    el.width = canvas.width; el.height = canvas.height;
    el.getContext("2d").drawImage(canvas, 0, 0);
    const lbl = $("#vLabel");
    if (lbl) lbl.textContent = t("viewerPageOf", { a: S.page, b: S.pdf.numPages });
    markActiveThumb();
    drawOverlays();
  }

  function stagePoint(e) {
    const stage = $("#vStage");
    const r = stage.getBoundingClientRect();
    return { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
  }

  function onStageClick(e) {
    if (e.target.closest(".sign-overlay")) return;
    const kind = TOOLS[S.tool].viewer;
    const { fx, fy } = stagePoint(e);
    if (kind === "edit") {
      const text = ($("#optEditText") || {}).value || "";
      if (!text.trim()) { toast(t("editTextPh"), "err"); return; }
      const size = +($("#optSize") || {}).value || 16;
      const color = Engine.hexToRgb(($("#optColor") || {}).value || "#111827");
      S.annotations.push({
        page: S.page - 1, text, size, color,
        x: fx * S.pageW, y: S.pageH * (1 - fy) - size,
        fx, fy,
      });
      drawOverlays(); renderAnnList();
      toast(t("editPlaced"));
    } else if (kind === "sign") {
      if (!S.sig) { toast(t("sigHint"), "err"); return; }
      S.sigPlacement = { fx: Math.max(0, fx - 0.2), fy: Math.max(0, fy - 0.1), fw: 0.4 };
      drawOverlays();
      toast(t("sigPlaced"));
    }
  }

  function drawOverlays() {
    const stage = $("#vStage");
    if (!stage) return;
    $$(".sign-overlay", stage).forEach(el => el.remove());
    const kind = TOOLS[S.tool].viewer;
    if (kind === "edit") {
      S.annotations.forEach((a, i) => {
        if (a.page !== S.page - 1) return;
        const d = document.createElement("div");
        d.className = "sign-overlay";
        d.style.left = (a.fx * 100) + "%";
        d.style.top = (a.fy * 100) + "%";
        d.style.fontSize = Math.max(10, a.size * S.zoom * 0.72) + "px";
        d.style.color = "#" + a.color.map(c => Math.round(c * 255).toString(16).padStart(2, "0")).join("");
        d.style.fontFamily = "Helvetica, Arial, sans-serif";
        d.style.whiteSpace = "nowrap";
        d.textContent = a.text;
        d.title = "✕";
        d.addEventListener("click", ev => {
          ev.stopPropagation();
          S.annotations.splice(i, 1);
          drawOverlays(); renderAnnList();
        });
        stage.appendChild(d);
      });
    } else if (kind === "sign" && S.sig && S.sigPlacement) {
      const p = S.sigPlacement;
      const d = document.createElement("div");
      d.className = "sign-overlay";
      d.style.left = (p.fx * 100) + "%";
      d.style.top = (p.fy * 100) + "%";
      d.style.width = (p.fw * 100) + "%";
      d.innerHTML = `<img src="${S.sig}" alt=""><div class="sel-box"></div><div class="sel-handle"></div>`;
      stage.appendChild(d);
      makeDraggable(d, p);
      const handle = $(".sel-handle", d);
      handle.addEventListener("pointerdown", ev => {
        ev.preventDefault(); ev.stopPropagation();
        const startX = ev.clientX, startFw = p.fw;
        const move = e2 => { p.fw = Math.min(0.95, Math.max(0.08, startFw + (e2.clientX - startX) / stage.getBoundingClientRect().width)); d.style.width = (p.fw * 100) + "%"; };
        const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      });
    }
  }

  function makeDraggable(el, p) {
    el.addEventListener("pointerdown", ev => {
      if (ev.target.classList.contains("sel-handle")) return;
      ev.preventDefault(); ev.stopPropagation();
      const stage = $("#vStage");
      const r = stage.getBoundingClientRect();
      const startX = ev.clientX, startY = ev.clientY, startFx = p.fx, startFy = p.fy;
      const move = e2 => {
        p.fx = Math.min(1 - p.fw, Math.max(0, startFx + (e2.clientX - startX) / r.width));
        p.fy = Math.min(1, Math.max(0, startFy + (e2.clientY - startY) / r.height));
        el.style.left = (p.fx * 100) + "%";
        el.style.top = (p.fy * 100) + "%";
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  function renderAnnList() {
    const el = $("#annList");
    if (!el) return;
    if (!S.annotations.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<div style="margin-top:12px">${S.annotations.map((a, i) =>
      `<div class="file-item" style="margin-bottom:6px">
        <span class="fi-ico">✏️</span>
        <div class="fi-meta"><div class="fi-name">${escapeHtml(a.text)}</div>
        <div class="fi-sub">${t("pageOf", { a: a.page + 1, b: S.pdf ? S.pdf.numPages : "?" })}</div></div>
        <div class="fi-actions"><button class="mini-btn" data-ann="${i}">✕</button></div>
      </div>`).join("")}</div>`;
    $$("[data-ann]", el).forEach(b => b.addEventListener("click", () => {
      S.annotations.splice(+b.dataset.ann, 1);
      drawOverlays(); renderAnnList();
    }));
  }

  /* ---------- signature pad ---------- */
  function bindSignature() {
    const drawTab = $("#tabDraw"), typeTab = $("#tabType");
    const drawPane = $("#sigDrawPane"), typePane = $("#sigTypePane");
    drawTab.addEventListener("click", () => {
      drawTab.classList.add("active"); typeTab.classList.remove("active");
      drawPane.style.display = ""; typePane.style.display = "none";
    });
    typeTab.addEventListener("click", () => {
      typeTab.classList.add("active"); drawTab.classList.remove("active");
      typePane.style.display = ""; drawPane.style.display = "none";
    });
    const nameInput = $("#sigName"), preview = $("#sigPreview");
    nameInput.addEventListener("input", () => { preview.textContent = nameInput.value || "Your Name"; });
    $("#sigUseType").addEventListener("click", async () => {
      const name = nameInput.value.trim();
      if (!name) { toast(t("sigNamePh"), "err"); return; }
      S.sig = await typedSigDataUrl(name);
      showSigPreview();
      toast(t("sigPlaced"));
    });

    const canvas = $("#sigCanvas");
    const ctx = canvas.getContext("2d");
    let drawing = false, last = null;
    function fit() {
      const r = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = r.width * dpr; canvas.height = 170 * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111827";
    }
    requestAnimationFrame(fit);
    const pos = e => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    canvas.addEventListener("pointerdown", e => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", e => {
      if (!drawing) return;
      const p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p;
    });
    canvas.addEventListener("pointerup", () => { drawing = false; });
    $("#sigClear").addEventListener("click", () => { ctx.clearRect(0, 0, canvas.width, canvas.height); S.sig = null; showSigPreview(); });
    $("#sigUse").addEventListener("click", () => {
      const trimmed = trimCanvas(canvas);
      if (!trimmed) { toast(t("sigHint"), "err"); return; }
      S.sig = trimmed;
      showSigPreview();
      toast(t("sigPlaced"));
    });
  }
  function showSigPreview() {
    const box = $("#sigPreviewBox");
    if (!box) return;
    box.innerHTML = S.sig
      ? `<img src="${S.sig}" alt="" style="max-height:64px;background:#fff;border:1.5px solid var(--line2);border-radius:10px;padding:4px">`
      : "";
  }
  function trimCanvas(canvas) {
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    let minX = width, minY = height, maxX = 0, maxY = 0, found = false;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        if (data[(y * width + x) * 4 + 3] > 10) {
          found = true;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return null;
    const pad = 8;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(width, maxX + pad); maxY = Math.min(height, maxY + pad);
    const out = document.createElement("canvas");
    out.width = maxX - minX; out.height = maxY - minY;
    out.getContext("2d").drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }
  async function typedSigDataUrl(name) {
    try { await document.fonts.load("700 90px Caveat"); } catch (_) {}
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    ctx.font = "700 90px Caveat";
    c.width = Math.ceil(ctx.measureText(name).width) + 24;
    c.height = 120;
    ctx.font = "700 90px Caveat";
    ctx.fillStyle = "#111827"; ctx.textBaseline = "middle";
    ctx.fillText(name, 12, 62);
    return c.toDataURL("image/png");
  }

  /* ---------- pages organizer ---------- */
  async function initPagesOrganizer() {
    const slot = $("#viewerSlot");
    if (!slot || !S.files.length) return;
    try {
      S.pdf = await Engine.getPdfJs(S.files[0].data);
    } catch (e) {
      toast(/encrypt|password/i.test(e.message || "") ? t("toastEncrypted") : t("toastError"), "err");
      return;
    }
    S.pages = { order: Array.from({ length: S.pdf.numPages }, (_, i) => i), rotations: {} };
    slot.innerHTML = `
      <div class="panel">
        <h3><span class="step">2</span> ${t("tool_pages")} — <span id="pagesCount">${t("pagesCount", { n: S.pdf.numPages })}</span></h3>
        <div class="thumb-grid" id="pagesGrid"></div>
      </div>`;
    const grid = $("#pagesGrid");
    for (let i = 0; i < S.pdf.numPages; i++) {
      const card = document.createElement("div");
      card.className = "thumb-card";
      card.draggable = true;
      card.dataset.page = i;
      card.innerHTML = `
        <div class="thumb-tools">
          <button class="mini-btn" data-pact="rl" title="${t("pagesRotateL")}">↺</button>
          <button class="mini-btn" data-pact="rr" title="${t("pagesRotateR")}">↻</button>
          <button class="mini-btn" data-pact="del" title="${t("pagesDelete")}">✕</button>
        </div>
        <div class="thumb-label">${t("pageOf", { a: i + 1, b: S.pdf.numPages })}</div>`;
      const c = await Engine.renderPage(S.pdf, i + 1, 0.35);
      card.insertBefore(c, card.firstChild);
      grid.appendChild(card);
    }
    // actions
    $$(".thumb-card", grid).forEach(card => {
      $$("[data-pact]", card).forEach(b => b.addEventListener("click", e => {
        e.stopPropagation();
        const page = +card.dataset.page, act = b.dataset.pact;
        if (act === "del") {
          S.pages.order = S.pages.order.filter(p => p !== page);
          card.remove();
        } else {
          const delta = act === "rl" ? -90 : 90;
          S.pages.rotations[page] = ((S.pages.rotations[page] || 0) + delta + 360) % 360;
          const cv = $("canvas", card);
          cv.style.transform = `rotate(${S.pages.rotations[page]}deg)`;
        }
        const pc = $("#pagesCount");
        if (pc) pc.textContent = t("pagesCount", { n: S.pages.order.length });
      }));
      // drag & drop reorder
      card.addEventListener("dragstart", () => { card.classList.add("dragging"); });
      card.addEventListener("dragend", () => card.classList.remove("dragging"));
      card.addEventListener("dragover", e => { e.preventDefault(); card.classList.add("drop-target"); });
      card.addEventListener("dragleave", () => card.classList.remove("drop-target"));
      card.addEventListener("drop", e => {
        e.preventDefault();
        card.classList.remove("drop-target");
        const dragged = $(".thumb-card.dragging", grid);
        if (!dragged || dragged === card) return;
        const fromPage = +dragged.dataset.page, toPage = +card.dataset.page;
        const fromIdx = S.pages.order.indexOf(fromPage);
        const toIdx = S.pages.order.indexOf(toPage);
        S.pages.order.splice(fromIdx, 1);
        S.pages.order.splice(toIdx, 0, fromPage);
        if (fromIdx < toIdx) grid.insertBefore(dragged, card.nextSibling);
        else grid.insertBefore(dragged, card);
      });
    });
  }

  /* ---------- history view ---------- */
  function renderHistory() {
    const h = getHistory();
    view.innerHTML = `
      <div class="tool-head">
        <button class="back-link" id="backBtn">${t("backHome")}</button>
        <div class="tc-ico tc-5">🕘</div>
        <div><h2>${t("historyTitle")}</h2><p>${t("historySub")}</p></div>
      </div>
      <div id="histList"></div>`;
    $("#backBtn").addEventListener("click", () => go(""));
    const list = $("#histList");
    if (!h.length) {
      list.innerHTML = `<div class="empty-state"><div class="es-ico">🕘</div><p>${t("historyEmpty")}</p></div>`;
      return;
    }
    list.innerHTML = h.map(item => `
      <div class="history-item">
        <span class="hi-ico">${TOOLS[item.tool] ? TOOLS[item.tool].icon : "📄"}</span>
        <div class="hi-meta">
          <div class="hi-name">${escapeHtml(item.name)}</div>
          <div class="hi-sub">${TOOLS[item.tool] ? t("tool_" + item.tool) : item.tool} · ${new Date(item.ts).toLocaleString()} · ${Engine.fmtBytes(item.size)}</div>
        </div>
      </div>`).join("") +
      `<div style="margin-top:16px"><button class="btn btn-danger btn-sm" id="clearHist">${t("historyClear")}</button></div>`;
    $("#clearHist").addEventListener("click", () => {
      showModal({
        title: t("historyClear"), sub: t("historyEmpty"),
        actions: [
          { label: t("clearAll"), cls: "btn-danger", onClick: () => { localStorage.removeItem("pdfstudio_history"); toast(t("toastCleared")); renderHistory(); } },
          { label: "Cancel", cls: "btn-ghost" },
        ],
      });
    });
  }

  /* ---------- settings view ---------- */
  function renderSettings() {
    const settings = getSettings();
    const dark = document.documentElement.dataset.theme === "dark";
    view.innerHTML = `
      <div class="tool-head">
        <button class="back-link" id="backBtn">${t("backHome")}</button>
        <div class="tc-ico tc-7">⚙️</div>
        <div><h2>${t("settingsTitle")}</h2><p>${t("settingsSub")}</p></div>
      </div>
      <div class="panel" style="margin-bottom:18px">
        <h3>${t("settingsLang")}</h3>
        <div class="lang-grid" id="langGrid">
          ${LANGS.map(l => `<button class="lang-card ${l.code === getLang() ? "active" : ""}" data-lang="${l.code}">
            <span class="lc-flag">${l.flag}</span>
            <span>${l.native}<small>${l.name}</small></span></button>`).join("")}
        </div>
      </div>
      <div class="panel" style="margin-bottom:18px">
        <h3>${t("settingsTheme")}</h3>
        <div class="toggle-row">
          <span>${dark ? t("themeDark") : t("themeLight")}</span>
          <label class="switch"><input type="checkbox" id="themeSwitch" ${dark ? "checked" : ""}><span class="sl"></span></label>
        </div>
        <div class="toggle-row">
          <span>${t("settingsQuality")}</span>
          <select id="qualitySel" style="padding:9px 12px;border:1.5px solid var(--line2);border-radius:10px;background:var(--card2);color:var(--ink)">
            <option value="low" ${settings.quality === "low" ? "selected" : ""}>${t("qualityLow")}</option>
            <option value="med" ${settings.quality === "med" ? "selected" : ""}>${t("qualityMed")}</option>
            <option value="high" ${settings.quality === "high" ? "selected" : ""}>${t("qualityHigh")}</option>
          </select>
        </div>
        <div class="toggle-row">
          <span>${t("settingsClearHistory")}</span>
          <button class="btn btn-danger btn-sm" id="clearHistBtn">${t("historyClear")}</button>
        </div>
        <div class="toggle-row">
          <span>${t("settingsReset")}</span>
          <button class="btn btn-ghost btn-sm" id="resetBtn">${t("settingsReset")}</button>
        </div>
      </div>
      <div class="panel">
        <h3>${t("settingsAbout")}</h3>
        <p style="color:var(--ink2);font-size:14px;line-height:1.7">${t("aboutText")}</p>
        <div class="dev-card">
          <div class="dev-avatar">MK</div>
          <div class="dc-meta">
            <div class="dc-role">${t("devLabel")}</div>
            <div class="dc-name">${DEV_NAME}</div>
            <a class="dc-mail" href="mailto:${DEV_EMAIL}">${DEV_EMAIL}</a>
          </div>
          <button class="btn btn-ghost btn-sm" id="contactDevBtn">✉ ${t("contactDev")}</button>
        </div>
        <div class="about-meta">
          <span>${t("versionLabel")} v${APP_VERSION}</span>
          <span>17 ${t("sectionTools")}</span>
          <span>14 ${t("settingsLang")}</span>
        </div>
        <div class="about-links">
          <button class="btn btn-primary btn-sm" id="aboutBugBtn">🐞 ${t("reportBug")}</button>
          <button class="btn btn-ghost btn-sm" id="aboutShareBtn">🔗 ${t("shareApp")}</button>
        </div>
      </div>`;
    $("#backBtn").addEventListener("click", () => go(""));
    const cdb = $("#contactDevBtn");
    if (cdb) cdb.addEventListener("click", () => { window.location.href = "mailto:${DEV_EMAIL}"; });
    const abb = $("#aboutBugBtn");
    if (abb) abb.addEventListener("click", openBugReport);
    const asb = $("#aboutShareBtn");
    if (asb) asb.addEventListener("click", async () => {
      try {
        if (navigator.share) { await navigator.share({ title: "PDF Studio", url: location.href }); return; }
        await navigator.clipboard.writeText(location.href);
        toast(t("linkCopied"));
      } catch (_) {}
    });
    $$(".lang-card", view).forEach(c => c.addEventListener("click", () => {
      setLang(c.dataset.lang);
      renderSettings();
    }));
    $("#themeSwitch").addEventListener("change", e => {
      setTheme(e.target.checked ? "dark" : "light");
      renderSettings();
    });
    $("#qualitySel").addEventListener("change", e => {
      const s = getSettings(); s.quality = e.target.value; saveSettings(s);
      toast(t("settingsSaved"));
    });
    $("#clearHistBtn").addEventListener("click", () => {
      localStorage.removeItem("pdfstudio_history");
      toast(t("toastCleared"));
    });
    $("#resetBtn").addEventListener("click", () => {
      showModal({
        title: t("settingsReset"), sub: t("aboutText"),
        actions: [
          { label: t("settingsReset"), cls: "btn-danger", onClick: () => {
            localStorage.removeItem("pdfstudio_history");
            localStorage.removeItem("pdfstudio_settings");
            setLang("en"); setTheme("light");
            toast(t("settingsSaved")); renderSettings();
          } },
          { label: "Cancel", cls: "btn-ghost" },
        ],
      });
    });
  }

  /* ---------- shell wiring ---------- */
  function initShell() {
    // language select
    const sel = $("#langSelect");
    sel.innerHTML = LANGS.map(l => `<option value="${l.code}">${l.native}</option>`).join("");
    sel.value = getLang();
    sel.addEventListener("change", () => { setLang(sel.value); render(); });

    // theme
    $("#themeToggle").addEventListener("click", () => {
      setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    });

    // nav
    $$(".nav-item").forEach(b => b.addEventListener("click", () => {
      const r = b.dataset.route || "home";
      if (r.startsWith("tool:")) go("tool/" + r.slice(5));
      else go(r === "home" ? "" : r);
    }));
    // bug report (sidebar button + keyboard shortcut)
    const bugBtn = $("#bugBtn");
    if (bugBtn) bugBtn.addEventListener("click", openBugReport);
    document.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "B" || e.key === "b")) {
        e.preventDefault(); openBugReport();
      }
    });

    const toggleSidebar = () => $("#sidebar").classList.toggle("open");
    $("#sidebarToggle").addEventListener("click", toggleSidebar);
    $("#mobileMenu").addEventListener("click", toggleSidebar);

    // search
    $("#globalSearch").addEventListener("input", e => {
      if (S.route !== "home") go("");
      else applySearch(e.target.value);
    });

    // topbar upload → route by file type
    $("#uploadBtn").addEventListener("click", () => {
      hiddenFile.accept = ".pdf,.png,.jpg,.jpeg,.webp,.txt,.md";
      hiddenFile.multiple = false;
      hiddenFile.value = "";
      hiddenFile.click();
    });
    hiddenFile.addEventListener("change", async () => {
      const f = hiddenFile.files[0];
      if (!f) return;
      const ext = f.name.split(".").pop().toLowerCase();
      let tool = "merge";
      if (["png", "jpg", "jpeg", "webp"].includes(ext)) tool = "jpg2pdf";
      else if (["txt", "md"].includes(ext)) tool = "text2pdf";
      go("tool/" + tool);
      // wait for view render, then preload
      setTimeout(async () => {
        const data = await Engine.readFile(f);
        S.files = [{ name: f.name, size: f.size, type: f.type, data }];
        renderFileList();
        if (TOOLS[tool].viewer) initViewer();
      }, 60);
    });
  }

  /* ---------- init ---------- */
  initTheme();
  setLang(getLang());
  initShell();
  render();
})();
