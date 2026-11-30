# PDF Studio

**A private, offline-first PDF toolkit — 25 tools, 14 languages, dark mode.**

Built by **Manish Kumar Singh** · [manishkumars264@gmail.com](mailto:manishkumars264@gmail.com)

Files are processed on your device and never uploaded. The only server-side work is
AES-256 encryption/decryption, which runs on the bundled local Python server.

---

## Run it

```bash
pip3 install -r requirements.txt
python3 server.py --host 0.0.0.0 --port 8000
```

Open <http://localhost:8000>. No build step and no bundler.

**Tests** (optional, needs Node):

```bash
npm install
npm test
```

## Tools (25)

| Organize | Edit & Sign | Convert | Security |
| --- | --- | --- | --- |
| Merge PDF | Edit PDF (place text) | PDF → JPG | Protect (AES-256) |
| Split PDF | Sign PDF (draw / type) | PDF → PNG | Unlock PDF |
| Organize pages (drag, rotate, delete) | Watermark | PDF → Text | PDF info / analyzer |
| Compress PDF | Page numbers | PDF → Word (.docx) | |
| Rotate PDF | Edit metadata | PDF → Excel (.xlsx) | |
| Delete pages | | PDF → PowerPoint (.pptx) | |
| N-up / booklet | | JPG / PNG / WebP → PDF | |
| Grayscale PDF | | Text → PDF | |
| | | OCR — scan to text | |

All 25 tools are keyboard-searchable from the top bar and reachable at
`#/tool/<name>`.

## Languages

English, Français, Español, हिन्दी, العربية (RTL), 中文, 日本語, 한국어, Deutsch,
Italiano, Português, Русский, Türkçe, বাংলা — **268 translated keys each, with
automated parity checking**.

## Reporting a bug

Three ways in, all wired to the developer's inbox:

- **🐞 Report a Bug** button in the sidebar
- **Report a bug** button in the home footer or Settings → About
- <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>B</kbd>

The form opens a pre-filled email containing a description, reproduction steps,
and a diagnostics block (version, language, theme, browser, which libraries
loaded, and the active tool). Reports go to **manishkumars264@gmail.com**.

## Architecture

```
index.html          app shell + CDN libraries
css/style.css       design system, light/dark, RTL
js/i18n.js          14 dictionaries + i18n engine
js/pdf-engine.js    all PDF operations
js/app.js           router, views, viewer, signature pad, bug report
server.py           static server + AES protect/unlock/info/merge API
tests/run.js        43-check automated suite
```

- **Client-side** — `pdf-lib` (merge, split, rotate, watermark, sign, page
  numbers, metadata, N-up, crop), `pdf.js` (rendering, text extraction),
  `jsPDF` (text → PDF), `Tesseract.js` (OCR, lazy-loaded).
- **Server-side** — `pypdf` + `cryptography` for AES-256 and metadata.
- **Office export** — the `.docx` / `.xlsx` / `.pptx` writers build valid OOXML
  archives directly in the browser (no external converter, no upload). Verified
  as well-formed ZIPs with parseable XML.

## Verification

`npm test` runs 43 checks against the real libraries in jsdom: all 25 tool
routes, 14 languages plus Arabic RTL, the developer identity and bug-report
flow, plus engine checks that transform real PDFs (merge, split, rotate,
compress, watermark, numbering, annotations, reorder, N-up, crop, metadata,
delete/extract/reverse pages, text→PDF) and validate the OOXML packages. Live
AES-256 protect/unlock round-trips are included when the server is running.

## Notes and limits

- **Compress** strips object streams and metadata; it does not re-encode images
  (that needs Ghostscript), so savings vary by source file.
- **OCR** caps at 10 pages and downloads Tesseract on first use (~10 MB).
- **PDF → Word** rebuilds text as paragraphs, not pixel-perfect layout. Scanned
  PDFs need OCR first.
- CDN libraries load from jsdelivr in your browser; if they are blocked the
  tools cannot run and the app says so explicitly rather than hanging.
- 100 MB request limit on the server API. Passwords are used in memory only.

## License

MIT © 2026 Manish Kumar Singh. See [LICENSE](LICENSE).
