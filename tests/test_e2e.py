import socket
import tempfile
import threading
from pathlib import Path
import pytest
from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

from app import create_app
from config import TestingConfig


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture()
def live_server_url():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = str(Path(tmpdir) / "e2e_sahaaya.db")

        class E2EConfig(TestingConfig):
            DATABASE_PATH = db_path
            AUTO_SEED = True

        app = create_app(E2EConfig)
        port = _free_port()
        server = make_server("127.0.0.1", port, app)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{port}"
        finally:
            server.shutdown()


def test_phase1_smoke_and_responsive_viewports(live_server_url):
    screenshots_dir = Path("screenshots")
    screenshots_dir.mkdir(exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        console_errors = []
        page.on("pageerror", lambda err: console_errors.append(str(err)))

        page.goto(live_server_url, wait_until="networkidle")
        page.wait_for_selector("text=Field Dashboard")

        # Verify seeded stats appear on dashboard
        page.wait_for_selector(".stat-card:has-text('Households') .stat-value:text-is('6')")
        page.wait_for_selector(".stat-card:has-text('Patients') .stat-value:text-is('12')")

        # Capture 1280px, 768px, 360px screenshots & check no horizontal overflow
        for width, height, name in [
            (1280, 800, "dashboard_1280.png"),
            (768, 1024, "dashboard_768.png"),
            (360, 800, "dashboard_360.png"),
        ]:
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_timeout(150)
            overflow = page.evaluate(
                "document.documentElement.scrollWidth > document.documentElement.clientWidth"
            )
            assert overflow is False, f"Horizontal scroll detected at {width}px"
            page.screenshot(path=str(screenshots_dir / name), full_page=True)

        # Reset to desktop for flow test
        page.set_viewport_size({"width": 1280, "height": 800})

        # 1. Add a household
        page.click("button:has-text('Add household')")
        page.fill("#hh-head", "Kiran Sharma")
        page.fill("#hh-village", "Rampur")
        page.fill("#hh-members", "3")
        page.click("button:has-text('Save household')")
        page.wait_for_selector("text=HH-0007")

        # 2. Add a patient from household detail
        page.click("button:has-text('Add patient')")
        page.fill("#pt-name", "Neha Sharma")
        page.fill("#pt-age", "28")
        page.click("button:has-text('Save patient')")
        page.wait_for_selector("h2:has-text('Neha Sharma')")

        # 3. Record a visit from patient detail
        page.click("button:has-text('Add visit')")
        page.fill("#vs-obs", "Routine check went well")
        page.click("button:has-text('Save visit')")

        # 4. Prompt "Schedule a follow-up?" -> Schedule follow-up
        page.wait_for_selector("text=Schedule a follow-up?")
        page.click("button:has-text('Schedule follow-up')")
        page.fill("#fu-reason", "Check wellness progress")
        page.click("button:has-text('Save follow-up')")
        page.wait_for_selector("h2:has-text('Follow-ups')")

        # 5. Confirm dashboard stats updated
        page.goto(f"{live_server_url}/#/dashboard", wait_until="networkidle")
        page.wait_for_selector(".stat-card:has-text('Households') .stat-value:text-is('7')")
        page.wait_for_selector(".stat-card:has-text('Patients') .stat-value:text-is('13')")
        page.wait_for_selector(".stat-card:has-text('Completed visits') .stat-value:text-is('16')")

        assert console_errors == [], f"Uncaught page errors: {console_errors}"
        browser.close()
