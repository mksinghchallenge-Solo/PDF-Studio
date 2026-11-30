#!/usr/bin/env python3
"""
PDF Studio — backend server. Author: Manish Kumar Singh <manishkumars264@gmail.com>

Serves the static SPA and provides a small JSON API for operations that
need real PDF cryptography (AES encryption / decryption) via pypdf.

Run:  python3 server.py [--port 8000] [--host 0.0.0.0]
"""
import argparse
import base64
import io
import json
import mimetypes
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
MAX_BODY = 100 * 1024 * 1024  # 100 MB

try:
    from pypdf import PdfReader, PdfWriter
    HAS_PYPDF = True
except Exception:
    HAS_PYPDF = False

try:
    import cryptography  # noqa: F401  (required by pypdf for AES-256)
    HAS_CRYPTO = True
except Exception:
    HAS_CRYPTO = False


def b64_to_bytes(s: str) -> bytes:
    if s.startswith("data:"):
        s = s.split(",", 1)[1]
    return base64.b64decode(s)


def bytes_to_b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


class Handler(BaseHTTPRequestHandler):
    server_version = "PDFStudio/1.0"

    # ---------- helpers ----------
    def _send_json(self, code, obj, head_only=False):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD")
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            raise ValueError("Invalid request size")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # ---------- guarded dispatch ----------
    # Any unhandled exception must still produce a response: a dropped socket
    # is what makes a reverse proxy report 502 instead of a real error page.
    def _dispatch(self, fn):
        try:
            fn()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # pragma: no cover - defensive
            self._safe_error(exc)

    def _safe_error(self, exc):
        traceback.print_exc()
        try:
            if self.wfile.closed:
                return
            self._send_json(500, {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})
        except Exception:
            pass

    def do_GET(self):
        self._dispatch(self._do_GET)

    def do_HEAD(self):
        self._dispatch(self._do_HEAD)

    def do_POST(self):
        self._dispatch(self._do_POST)

    # ---------- routing ----------
    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def _do_GET(self):
        self._serve(head_only=False)

    def _do_HEAD(self):
        # Health probes (including preview proxies) send HEAD. Without this the
        # stdlib answers 501, which proxies surface to the browser as a 502.
        self._serve(head_only=True)

    def _serve(self, head_only):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            return self._send_json(200, {
                "ok": True,
                "service": "PDF Studio",
                "version": "1.1.0",
                "pypdf": HAS_PYPDF,
                "cryptography": HAS_CRYPTO,
            }, head_only=head_only)

        # static files
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        # strip query/fragment already handled by urlparse; decode %20 etc.
        rel = unquote(rel)
        # prevent directory traversal
        rel = os.path.normpath(rel).replace("\\", "/")
        if rel.startswith("..") or rel.startswith("/"):
            return self._send_json(403, {"ok": False, "error": "Forbidden"}, head_only=head_only)
        full = os.path.join(ROOT, rel)
        if not os.path.isfile(full):
            # SPA fallback for client routes
            if "." not in os.path.basename(rel):
                full = os.path.join(ROOT, "index.html")
            else:
                return self._send_json(404, {"ok": False, "error": "Not found"}, head_only=head_only)

        ctype, _ = mimetypes.guess_type(full)
        ctype = ctype or "application/octet-stream"
        if full.endswith(".js"):
            ctype = "application/javascript; charset=utf-8"
        elif full.endswith(".css"):
            ctype = "text/css; charset=utf-8"
        elif full.endswith(".html"):
            ctype = "text/html; charset=utf-8"

        try:
            with open(full, "rb") as f:
                data = f.read()
        except OSError:
            return self._send_json(500, {"ok": False, "error": "Read failed"}, head_only=head_only)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def _do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if not HAS_PYPDF:
            return self._send_json(503, {"ok": False, "error": "pypdf not installed on server"})
        try:
            payload = self._read_json()
        except Exception as e:
            return self._send_json(400, {"ok": False, "error": f"Bad JSON: {e}"})

        try:
            if path == "/api/protect":
                return self._handle_protect(payload)
            if path == "/api/unlock":
                return self._handle_unlock(payload)
            if path == "/api/info":
                return self._handle_info(payload)
            if path == "/api/merge":
                return self._handle_merge(payload)
            return self._send_json(404, {"ok": False, "error": "Unknown endpoint"})
        except Exception as e:
            return self._send_json(500, {"ok": False, "error": str(e)})

    # ---------- API handlers ----------
    def _handle_protect(self, payload):
        pdf_b64 = payload.get("pdf", "")
        owner = payload.get("ownerPassword") or payload.get("password") or ""
        user = payload.get("userPassword") or ""
        if not pdf_b64:
            return self._send_json(400, {"ok": False, "error": "Missing pdf"})
        if not owner and not user:
            return self._send_json(400, {"ok": False, "error": "Password required"})
        reader = PdfReader(io.BytesIO(b64_to_bytes(pdf_b64)))
        if reader.is_encrypted:
            try:
                reader.decrypt(payload.get("currentPassword") or "")
            except Exception:
                pass
        writer = PdfWriter()
        for page in reader.pages:
            writer.add_page(page)
        # AES-256 encryption (V5, R6) — modern, secure
        writer.encrypt(
            user_password=user or owner,
            owner_password=owner or user,
            algorithm="AES-256",
        )
        buf = io.BytesIO()
        writer.write(buf)
        return self._send_json(200, {"ok": True, "pdf": bytes_to_b64(buf.getvalue())})

    def _handle_unlock(self, payload):
        pdf_b64 = payload.get("pdf", "")
        password = payload.get("password") or ""
        if not pdf_b64:
            return self._send_json(400, {"ok": False, "error": "Missing pdf"})
        reader = PdfReader(io.BytesIO(b64_to_bytes(pdf_b64)))
        if reader.is_encrypted:
            res = reader.decrypt(password)
            if res == 0:
                return self._send_json(401, {"ok": False, "error": "Wrong password"})
        writer = PdfWriter()
        for page in reader.pages:
            writer.add_page(page)
        buf = io.BytesIO()
        writer.write(buf)
        return self._send_json(200, {"ok": True, "pdf": bytes_to_b64(buf.getvalue())})

    def _handle_info(self, payload):
        pdf_b64 = payload.get("pdf", "")
        if not pdf_b64:
            return self._send_json(400, {"ok": False, "error": "Missing pdf"})
        data = b64_to_bytes(pdf_b64)
        reader = PdfReader(io.BytesIO(data))
        meta = reader.metadata or {}
        info = {
            "pages": len(reader.pages),
            "encrypted": bool(reader.is_encrypted),
            "size": len(data),
            "title": str(meta.get("/Title") or ""),
            "author": str(meta.get("/Author") or ""),
            "subject": str(meta.get("/Subject") or ""),
            "creator": str(meta.get("/Creator") or ""),
            "producer": str(meta.get("/Producer") or ""),
            "created": str(meta.get("/CreationDate") or ""),
            "modified": str(meta.get("/ModDate") or ""),
        }
        # page sizes
        sizes = []
        for p in reader.pages[:50]:
            box = p.mediabox
            sizes.append([float(box.width), float(box.height)])
        info["pageSizes"] = sizes
        return self._send_json(200, {"ok": True, "info": info})

    def _handle_merge(self, payload):
        files = payload.get("files", [])
        if not files:
            return self._send_json(400, {"ok": False, "error": "No files"})
        writer = PdfWriter()
        for f in files:
            raw = (f.get("pdf") or f.get("file") or f.get("data")) if isinstance(f, dict) else f
            if not raw:
                continue
            reader = PdfReader(io.BytesIO(b64_to_bytes(raw)))
            for page in reader.pages:
                writer.add_page(page)
        buf = io.BytesIO()
        writer.write(buf)
        return self._send_json(200, {"ok": True, "pdf": bytes_to_b64(buf.getvalue())})


def main():
    ap = argparse.ArgumentParser(description="PDF Studio server — Manish Kumar Singh <manishkumars264@gmail.com>")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"PDF Studio running at http://{args.host}:{args.port}/")
    if not HAS_PYPDF:
        print("WARNING: pypdf not installed — install with: pip install pypdf")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
