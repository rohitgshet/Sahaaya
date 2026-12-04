"""Phase 3 Playwright E2E test with in-process SMTP capture server (no Docker needed)."""
import email
import email.policy
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _CaptureSMTPServer:
    """Minimal stdlib-free-of-external-deps SMTP capture server for E2E."""

    def __init__(self, port: int):
        self.port = port
        self.messages: list[email.message.EmailMessage] = []
        self._stop = threading.Event()
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind(("127.0.0.1", port))
        self._sock.listen(5)
        self._sock.settimeout(0.5)
        self._thread = threading.Thread(target=self._serve, daemon=True)
        self._thread.start()

    def _serve(self):
        while not self._stop.is_set():
            try:
                conn, _ = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            threading.Thread(target=self._handle_client, args=(conn,), daemon=True).start()

    def _handle_client(self, conn: socket.socket):
        with conn:
            conn.sendall(b"220 sahaaya-test SMTP ready\r\n")
            buf = b""
            in_data = False
            data_lines = []
            while True:
                chunk = conn.recv(4096)
                if not chunk:
                    break
                buf += chunk
                while b"\r\n" in buf:
                    line, buf = buf.split(b"\r\n", 1)
                    if in_data:
                        if line == b".":
                            raw = b"\r\n".join(data_lines)
                            self.messages.append(
                                email.message_from_bytes(raw, policy=email.policy.default)
                            )
                            data_lines = []
                            in_data = False
                            conn.sendall(b"250 OK\r\n")
                        else:
                            if line.startswith(b".."):
                                line = line[1:]
                            data_lines.append(line)
                    else:
                        upper = line.upper()
                        if upper.startswith(b"EHLO") or upper.startswith(b"HELO"):
                            conn.sendall(b"250-sahaaya-test\r\n250 OK\r\n")
                        elif upper.startswith(b"MAIL FROM:") or upper.startswith(b"RCPT TO:"):
                            conn.sendall(b"250 OK\r\n")
                        elif upper == b"DATA":
                            in_data = True
                            conn.sendall(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                        elif upper == b"QUIT":
                            conn.sendall(b"221 Bye\r\n")
                            return
                        else:
                            conn.sendall(b"250 OK\r\n")

    def close(self):
        self._stop.set()
        try:
            self._sock.close()
        except OSError:
            pass


def _make_exif_jpeg(path: Path):
    """Create a JPEG containing EXIF GPS data to verify client-side stripping."""
    img = Image.new("RGB", (400, 300), color=(20, 120, 110))
    exif = Image.Exif()
    exif[0x010F] = "DemoCamera"
    exif[0x8825] = {1: "N", 2: (12.0, 58.0, 0.0)}  # GPSInfo tag
    img.save(path, format="JPEG", exif=exif)


def _wait_http(url: str):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for _ in range(40):
        try:
            with opener.open(url, timeout=2) as r:
                if r.status < 500:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for {url}")


def test_phase3_hearing_aid_e2e_and_screenshots():
    smtp_port = _free_port()
    smtp_srv = _CaptureSMTPServer(smtp_port)
    screenshots_dir = ROOT / "screenshots"
    screenshots_dir.mkdir(exist_ok=True)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        tmp = Path(tmpdir)
        db_file = tmp / "e2e_phase3.db"
        photo_file = tmp / "hearing_aid_with_exif.jpg"
        _make_exif_jpeg(photo_file)

        env = {
            **os.environ,
            "DATABASE_URL": f"sqlite:///{db_file.as_posix()}",
            "SMTP_HOST": "127.0.0.1",
            "SMTP_PORT": str(smtp_port),
        }

        # Upgrade & seed temp DB
        subprocess.run(
            [sys.executable, "-m", "flask", "--app", "run.py", "db", "upgrade"],
            cwd=str(BACKEND_DIR),
            env=env,
            check=True,
        )
        subprocess.run(
            [sys.executable, "-m", "flask", "--app", "run.py", "seed"],
            cwd=str(BACKEND_DIR),
            env=env,
            check=True,
        )

        backend_proc = subprocess.Popen(
            [sys.executable, "run.py"],
            cwd=str(BACKEND_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        frontend_proc = subprocess.Popen(
            [sys.executable, "serve.py"],
            cwd=str(FRONTEND_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        try:
            _wait_http("http://127.0.0.1:5000/api/health")
            _wait_http("http://127.0.0.1:5173/")

            with sync_playwright() as p:
                browser = p.chromium.launch()
                context = browser.new_context(viewport={"width": 1280, "height": 800})
                page = context.new_page()

                # 1. Separate Admin login check, then User login
                page.goto("http://localhost:5173/#/admin-login", wait_until="networkidle")
                page.fill("#login-email", "asha1@sahaaya.org")
                page.fill("#login-password", "password123")
                page.click("button[type='submit']")
                page.wait_for_selector("text=Admin access required")

                page.click("button:has-text('User Login')")
                page.fill("#login-email", "asha1@sahaaya.org")
                page.fill("#login-password", "password123")
                page.click("button[type='submit']")

                # 2. Load demo data
                page.wait_for_selector("button:has-text('Load demo data')")
                page.click("button:has-text('Load demo data')")
                page.wait_for_selector(".stat-card:has-text('Open issues') .stat-value:text-is('1')")

                # Responsive screenshots at 1280, 768, 360
                for w, h, fname in [
                    (1280, 800, "phase3_1280.png"),
                    (768, 1024, "phase3_768.png"),
                    (360, 800, "phase3_360.png"),
                ]:
                    page.set_viewport_size({"width": w, "height": h})
                    page.wait_for_timeout(150)
                    overflow = page.evaluate(
                        "document.documentElement.scrollWidth > document.documentElement.clientWidth"
                    )
                    assert overflow is False, f"Horizontal overflow at {w}px"
                    page.screenshot(path=str(screenshots_dir / fname), full_page=True)

                page.set_viewport_size({"width": 1280, "height": 800})

                # 3. Hearing-aid scenario: Patient -> Report an issue -> Photo with EXIF -> Submit offline
                page.click("a[href='#/patients']")
                page.wait_for_selector("text=Savitri Bai")
                page.click(".list-item:has-text('Savitri Bai') button:has-text('Timeline')")
                page.click("button:has-text('Report an issue')")
                page.set_input_files("#iss-photo-input", str(photo_file))
                page.wait_for_selector("text=Photo compressed & EXIF metadata stripped.")

                # Go offline before submitting
                context.set_offline(True)
                page.check("#iss-consent")
                page.click("button:has-text('Submit & queue dispatch')")
                page.wait_for_selector("text=ISS-0003")

                # Verify stored blob in IndexedDB has NO EXIF APP1 marker (0xFFE1)
                has_exif = page.evaluate(
                    """async () => {
                        const dbs = await indexedDB.databases();
                        const target = dbs.find(d => d.name.startsWith('sahaaya_db_'));
                        return await new Promise((resolve) => {
                            const req = indexedDB.open(target.name);
                            req.onsuccess = () => {
                                const tx = req.result.transaction('blobs', 'readonly');
                                const all = tx.objectStore('blobs').getAll();
                                all.onsuccess = async () => {
                                    const last = all.result[all.result.length - 1];
                                    const bytes = new Uint8Array(await last.blob.arrayBuffer());
                                    let foundApp1 = false;
                                    for (let i = 0; i < bytes.length - 1; i++) {
                                        if (bytes[i] === 0xFF && bytes[i + 1] === 0xE1) foundApp1 = true;
                                    }
                                    resolve(foundApp1);
                                };
                            };
                        });
                    }"""
                )
                assert has_exif is False, "Stored JPEG still contained EXIF APP1 marker!"

                # Reload offline across routes
                for r in ["#/dashboard", "#/issues", "#/referrals", "#/education", "#/reports", "#/settings", "#/privacy"]:
                    page.goto(f"http://localhost:5173/{r}", wait_until="domcontentloaded")
                    page.wait_for_selector("#main-content")

                # 4. Go online and sync -> verify SMTP capture received 1 email with JPEG attachment
                context.set_offline(False)
                page.goto("http://localhost:5173/#/settings", wait_until="networkidle")
                page.click("button:has-text('Sync now')")
                page.wait_for_selector("#connection-badge-text:has-text('Synced')")

                assert len(smtp_srv.messages) == 1
                m1 = smtp_srv.messages[0]
                assert m1["Reply-To"] == "asha1@sahaaya.org"
                assert "ISS-0003" in m1["Subject"]
                assert len(list(m1.iter_attachments())) == 1

                # 5. Record Acknowledged -> Escalate to Level 2 -> Resolve with patient confirmation
                page.goto("http://localhost:5173/#/issues", wait_until="networkidle")
                page.click(".list-item:has-text('ISS-0003') button:has-text('Open')")
                page.click("button:has-text('Save response')")
                page.wait_for_selector("text=Acknowledged")

                page.click("button:has-text('Escalate to Level 2')")
                page.click(".modal-card button:has-text('Escalate now')")
                page.wait_for_selector("text=Escalated to Level 2.")

                page.goto("http://localhost:5173/#/settings", wait_until="networkidle")
                page.click("button:has-text('Sync now')")
                page.wait_for_selector("#connection-badge-text:has-text('Synced')")
                assert len(smtp_srv.messages) == 2
                assert smtp_srv.messages[1]["To"] == "phc-officer-demo@sahaaya-demo.test"

                page.goto("http://localhost:5173/#/issues", wait_until="networkidle")
                page.click(".list-item:has-text('ISS-0003') button:has-text('Open')")
                page.fill("#iss-res-note", "Hearing aid replaced and tested")
                page.check("#iss-pat-confirmed")
                page.click("button:has-text('Mark resolved')")
                page.wait_for_selector("text=Schedule a follow-up?")
                page.click(".modal-card button:has-text('Cancel')")
                page.wait_for_selector("text=Resolved")

                # 6. Offline CSV export
                context.set_offline(True)
                page.goto("http://localhost:5173/#/reports", wait_until="domcontentloaded")
                with page.expect_download() as dl_info:
                    page.click("button:has-text('Export Issues CSV')")
                dl = dl_info.value
                assert dl.suggested_filename.endswith(".csv")

                browser.close()
        finally:
            if backend_proc.poll() is None:
                backend_proc.terminate()
                backend_proc.wait(timeout=5)
            if frontend_proc.poll() is None:
                frontend_proc.terminate()
                frontend_proc.wait(timeout=5)
            smtp_srv.close()
