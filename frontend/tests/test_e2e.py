"""Phase 2 End-to-End Playwright test against live backend, Postgres, Mailpit, and frontend static server."""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import uuid
from pathlib import Path

import psycopg
import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"

FRONTEND_URL = "http://localhost:5173"
BACKEND_URL = "http://localhost:5000"
MAILPIT_API = "http://localhost:8025/api/v1"
DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://sahaaya:sahaaya_dev_password@localhost:5432/sahaaya",
)


def _wait_http(url: str, timeout: float = 15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return
        except Exception:
            time.sleep(0.3)
    raise RuntimeError(f"Service at {url} did not become ready in time")


def _read_otp_from_mailpit(email: str) -> str:
    for _ in range(20):
        with urllib.request.urlopen(f"{MAILPIT_API}/messages") as r:
            data = json.loads(r.read().decode("utf-8"))
        msgs = [
            m for m in data.get("messages", [])
            if any(email in addr.get("Address", "") for addr in m.get("To", []))
        ]
        if msgs:
            msg_id = msgs[0]["ID"]
            with urllib.request.urlopen(f"{MAILPIT_API}/message/{msg_id}") as r:
                detail = json.loads(r.read().decode("utf-8"))
            match = re.search(r"\b(\d{6})\b", detail.get("Text", ""))
            if match:
                return match.group(1)
        time.sleep(0.3)
    raise AssertionError(f"OTP email not found in Mailpit for {email}")


def _start_backend():
    proc = subprocess.Popen(
        [sys.executable, "run.py"],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    _wait_http(f"{BACKEND_URL}/api/health")
    return proc


def _start_frontend():
    proc = subprocess.Popen(
        [sys.executable, "serve.py"],
        cwd=str(FRONTEND_DIR),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    _wait_http(FRONTEND_URL)
    return proc


def test_phase2_full_offline_sync_auth_and_isolation():
    backend_proc = _start_backend()
    frontend_proc = _start_frontend()

    user_a = f"e2e-a-{uuid.uuid4().hex[:6]}@example.org"
    user_b = f"e2e-b-{uuid.uuid4().hex[:6]}@example.org"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1280, "height": 800})
            page = context.new_page()

            # 1. Login via real email OTP from Mailpit
            page.goto(FRONTEND_URL, wait_until="networkidle")
            page.fill("#login-email", user_a)
            page.click("button:has-text('Send 6-digit code')")
            code_a = _read_otp_from_mailpit(user_a)
            page.fill("#login-code", code_a)
            page.click("button:has-text('Verify & Sign in')")

            # 2. Load demo data and verify dashboard
            page.wait_for_selector("button:has-text('Load demo data')")
            page.click("button:has-text('Load demo data')")
            page.wait_for_selector(".stat-card:has-text('Households') .stat-value:text-is('6')")

            # Verify Service Worker installed
            sw_ready = page.evaluate(
                "navigator.serviceWorker.ready.then(r => Boolean(r.active))"
            )
            assert sw_ready is True

            # 3. Add household online
            page.click("button:has-text('Add household')")
            page.fill("#hh-head", "Online Head")
            page.fill("#hh-village", "Syncpur")
            page.click("button:has-text('Save household')")
            page.wait_for_selector("text=HH-0007")

            # 4. Go offline and reload every route
            context.set_offline(True)
            for route in ["#/dashboard", "#/households", "#/patients", "#/visits", "#/followups", "#/settings"]:
                page.goto(f"{FRONTEND_URL}/{route}", wait_until="domcontentloaded")
                page.wait_for_selector("#main-content")

            # 5. Add a visit offline and verify Offline + pending count
            page.goto(f"{FRONTEND_URL}/#/visits/new", wait_until="domcontentloaded")
            page.fill("#vs-obs", "Offline visit observation")
            page.click("button:has-text('Save visit')")
            page.wait_for_selector("text=Schedule a follow-up?")
            page.click("button:has-text('Cancel')")
            page.wait_for_selector("#connection-badge-text:has-text('Offline')")

            # Reload offline and verify persistence
            page.reload(wait_until="domcontentloaded")
            page.wait_for_selector(".stat-card:has-text('Completed visits') .stat-value:text-is('16')")

            # 6. Go online and watch sync complete
            context.set_offline(False)
            page.click("a[href='#/settings']")
            page.click("button:has-text('Sync now')")
            page.wait_for_selector("#connection-badge-text:has-text('Synced')")

            # Verify rows in Postgres
            with psycopg.connect(DATABASE_URL) as conn:
                hh_count = conn.execute(
                    "SELECT COUNT(*) FROM households h JOIN users u ON u.id = h.owner_id WHERE u.email = %s",
                    (user_a,),
                ).fetchone()[0]
                assert hh_count == 7

            # 7. Stop backend mid-sync -> Sync failed, then restart & Retry succeeds
            backend_proc.terminate()
            backend_proc.wait(timeout=5)
            page.click("button:has-text('Sync now')")
            page.wait_for_selector("#connection-badge-text:has-text('Sync failed')")

            backend_proc = _start_backend()
            page.click("button:has-text('Sync now')")
            page.wait_for_selector("#connection-badge-text:has-text('Synced')")

            # 8. Invalid/expired token keeps data intact and prompts Sign in again
            page.evaluate(
                """
                const s = JSON.parse(localStorage.getItem('sahaaya_session'));
                s.token = 'invalid-token';
                localStorage.setItem('sahaaya_session', JSON.stringify(s));
                """
            )
            page.click("button:has-text('Sync now')")
            page.wait_for_selector("#connection-badge-text:has-text('Sign in required')")
            page.goto(f"{FRONTEND_URL}/#/dashboard", wait_until="networkidle")
            page.wait_for_selector("text=Sign in again to sync your changes.")
            page.wait_for_selector(".stat-card:has-text('Households') .stat-value:text-is('7')")

            # 9. Second user isolation
            context2 = browser.new_context(viewport={"width": 1280, "height": 800})
            page2 = context2.new_page()
            page2.goto(FRONTEND_URL, wait_until="networkidle")
            page2.fill("#login-email", user_b)
            page2.click("button:has-text('Send 6-digit code')")
            code_b = _read_otp_from_mailpit(user_b)
            page2.fill("#login-code", code_b)
            page2.click("button:has-text('Verify & Sign in')")
            page2.wait_for_selector("text=No local records yet")
            context2.close()
            browser.close()
    finally:
        if backend_proc.poll() is None:
            backend_proc.terminate()
        if frontend_proc.poll() is None:
            frontend_proc.terminate()
