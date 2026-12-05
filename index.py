"""Root Vercel Flask entrypoint: serves /api/* and static frontend/ assets without rewrites."""
import sys
from pathlib import Path
from flask import send_from_directory

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import create_app

app = create_app()


@app.route("/<path:filename>", methods=["GET"])
def serve_frontend_asset(filename: str):
    """Serve static frontend files for single-URL deployment (e.g. Vercel)."""
    target = FRONTEND_DIR / filename
    if target.is_file():
        resp = send_from_directory(str(FRONTEND_DIR), filename)
        if filename == "service-worker.js":
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            resp.headers["Service-Worker-Allowed"] = "/"
        return resp
    return send_from_directory(str(FRONTEND_DIR), "index.html")


@app.route("/__frontend_root__", methods=["GET"])
def _unused():
    return "", 204


# Replace the JSON-only '/' root on Vercel with frontend/index.html
app.view_functions["api_root"] = lambda: send_from_directory(str(FRONTEND_DIR), "index.html")
