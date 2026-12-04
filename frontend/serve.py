"""Static file server for SAHAAYA frontend (stdlib http.server)."""
import functools
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FRONTEND_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("FRONTEND_PORT", "5173"))
HOST = os.environ.get("FRONTEND_HOST", "0.0.0.0")
API_ORIGIN = os.environ.get("API_ORIGIN", "http://localhost:5000")


class SahaayaStaticHandler(SimpleHTTPRequestHandler):
    """Serve static frontend assets with strict security and SW cache headers."""

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webmanifest": "application/manifest+json; charset=utf-8",
    }

    def end_headers(self):
        path = self.path.split("?", 1)[0]
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' {API_ORIGIN} http://127.0.0.1:5000",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")

        if path == "/service-worker.js":
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.send_header("Service-Worker-Allowed", "/")
        elif path.endswith(".html") or path == "/":
            self.send_header("Cache-Control", "no-cache")

        super().end_headers()

    def log_message(self, format, *args):
        # Keep console output clean
        return


def main():
    handler = functools.partial(SahaayaStaticHandler, directory=str(FRONTEND_DIR))
    server = ThreadingHTTPServer((HOST, PORT), handler)
    print(f"SAHAAYA frontend serving {FRONTEND_DIR} at http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
