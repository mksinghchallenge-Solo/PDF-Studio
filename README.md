# PDF Studio

A private-by-default PDF toolkit that runs in the browser. **17 tools, 14 languages, dark mode.**
Files are processed on your device — nothing is uploaded — except AES-256 protect/unlock, which
runs locally on the bundled Python server.

## Run it

```bash
pip3 install -r requirements.txt
python3 server.py --host 0.0.0.0 --port 8000
```

Then open <http://localhost:8000>.

No build step, no bundler, no `npm install` — just static files plus a small stdlib HTTP server.

## Tools

| Organize | Edit & Sign | Convert | Security |
| --- | --- | --- | --- |
| Merge PDF | Edit PDF (place text) | PDF → JPG | Protect (AES-256) |
| Split PDF | Sign PDF (draw / type) | PDF → Text | Unlock PDF |
| Organize pages (drag, rotate, delete) | Watermark | JPG → PDF | PDF info / analyzer |
| Compress | Page numbers | Text → PDF | |
| Rotate | | OCR (17 languages) | |

## How it works

- **Client-side** — `pdf-lib` (merge, split, rotate, watermark, sign, page numbers), `pdf.js`
  (rendering, thumbnails, text extraction), `jsPDF` (text → PDF), `Tesseract.js` (OCR, lazy-loaded).
- **Server-side** — `pypdf` + `cryptography` handle AES-256 encryption and decryption, plus
  metadata extraction. These are the only endpoints that ever see bytes.
- **Storage** — everything is `localStorage`: theme, language, settings, and a local history list
  of recent operations (filenames only, never file contents).

## Files

```
index.html          app shell + CDN libraries
css/style.css       design system, light/dark themes, RTL support
js/i18n.js          14 language dictionaries + i18n engine
js/pdf-engine.js    all PDF operations (client + API calls)
js/app.js           router, views, viewer, signature pad, history
server.py           static file server + AES protect/unlock/info/merge API
```

## Languages

English, Français, Español, हिन्दी, العربية (RTL), 中文, 日本語, 한국어, Deutsch, Italiano,
Português, Русский, Türkçe, বাংলা.

## Notes

- 100 MB request limit on the API.
- Passwords are used in memory only and never logged or stored.
- OCR is capped at 10 pages per run to keep the browser responsive.
- **Compress** removes object streams and metadata; it does not re-encode images
  (that would need Ghostscript). Savings vary with the source PDF.
- The server implements `HEAD` and wraps every request in a guard, so health
  probes and malformed input get a real HTTP response instead of a dropped
  socket (which reverse proxies would report as a 502).

## Verification

The app was checked with two harnesses (jsdom + the real pdf-lib / pdf.js /
jsPDF builds):

- **UI suite** — 39 checks: all 17 tool routes render, history and settings
  views, 14 languages including Arabic RTL, theme toggle, search filtering.
- **Engine suite** — 25 checks: real PDFs built and transformed through merge,
  split, rotate, compress, watermark, page numbers, add text, reorder, image
  embed, text→PDF and image→PDF, plus live AES-256 protect/unlock round-trips
  and wrong-password rejection.

All checks pass.
