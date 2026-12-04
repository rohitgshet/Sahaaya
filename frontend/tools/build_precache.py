"""Generate versioned PRECACHE_URLS and hash in frontend/service-worker.js."""
import hashlib
import json
import re
from pathlib import Path

FRONTEND_DIR = Path(__file__).resolve().parent.parent
SW_PATH = FRONTEND_DIR / "service-worker.js"

SKIP_DIRS = {"tests", "tools", "__pycache__"}
SKIP_FILES = {"serve.py", "service-worker.js"}


def collect_assets() -> list[Path]:
    files: list[Path] = []
    for path in sorted(FRONTEND_DIR.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(FRONTEND_DIR)
        if any(part in SKIP_DIRS for part in rel.parts):
            continue
        if rel.name in SKIP_FILES or rel.name.startswith("."):
            continue
        files.append(path)
    return files


def main():
    assets = collect_assets()
    hasher = hashlib.sha256()
    urls = ["/"]
    for p in assets:
        rel_url = "/" + p.relative_to(FRONTEND_DIR).as_posix()
        urls.append(rel_url)
        hasher.update(rel_url.encode("utf-8"))
        hasher.update(p.read_bytes())

    version = hasher.hexdigest()[:12]
    cache_name = f"sahaaya-v{version}"
    replacement = (
        "// PRECACHE_START\n"
        f'const CACHE_NAME = "{cache_name}";\n'
        f"const PRECACHE_URLS = {json.dumps(urls, indent=2)};\n"
        "// PRECACHE_END"
    )

    sw_text = SW_PATH.read_text(encoding="utf-8")
    updated = re.sub(
        r"// PRECACHE_START.*?// PRECACHE_END",
        replacement,
        sw_text,
        flags=re.DOTALL,
    )
    SW_PATH.write_text(updated, encoding="utf-8")
    print(f"Updated service-worker.js: {cache_name} ({len(urls)} URLs)")


if __name__ == "__main__":
    main()
