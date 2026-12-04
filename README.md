# SAHAAYA — Community Health Field Companion (Phase 1)

Built by **DELULU CODERS** for IEEE TechSage 2026.

## Phase 1 Scope
- **Local-first online shell**: Flask + SQLite backend, single HTML shell (`/`), and client-side rendering from IndexedDB (`sahaaya_db`).
- **Modules**: Dashboard, Households, Patients, Visits, Follow-ups.
- **Sync-ready**: Every client write atomically updates IndexedDB and queues an entry in the `outbox` store for Phase 2 push sync.

---

## Run Phase 1

### 1. Create and activate a virtual environment, then install dependencies

**Windows (PowerShell):**
```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Start the app (2 commands after venv setup)

**Windows / macOS / Linux:**
```bash
python run.py
```
Then open **http://127.0.0.1:5000** in your browser.
The SQLite database (`instance/sahaaya.db`) is created and seeded automatically on first run.

---

## Run Tests

```bash
# Backend unit & API tests
pytest tests/test_backend.py

# Frontend JS unit tests (Node 18+)
node --test tests/test_frontend.mjs

# End-to-end Playwright smoke test (requires Chromium: playwright install chromium)
pytest tests/test_e2e.py
```
