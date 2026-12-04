# SAHAAYA — Community Health Field Companion (Phase 2)

Built by **DELULU CODERS** for IEEE TechSage 2026.

## Architecture

```mermaid
flowchart LR
    Browser["Browser (http://localhost:5173)\nVanilla ES Modules + IndexedDB + Service Worker"]
    StaticSrv["frontend/serve.py\n(CSP + SW no-cache)"]
    API["backend/run.py (http://localhost:5000)\nFlask API + Bearer Auth + Sync"]
    PG[("PostgreSQL 16\n(server_seq + owner_id)")]
    SMTP["Mailpit / SMTP\n(1025 SMTP, 8025 Web UI)"]

    Browser -- "Static Shell & Assets" --> StaticSrv
    Browser -- "Authorization: Bearer <token>\nPOST /api/sync, GET /api/changes" --> API
    API -- "psycopg 3 pool" --> PG
    API -- "smtplib (6-digit OTP)" --> SMTP
```

### Key Design Decisions
- **Auth**: Passwordless 6-digit email codes via `smtplib` (HMAC-SHA256 hashed, 10-min TTL, max 5 attempts, 3 requests/15 min per email). Verified sessions issue an opaque bearer token (SHA-256 hashed in `sessions`, 30-day sliding expiry).
- **Sync & Conflict Resolution**:
  - Client writes atomically to user-scoped IndexedDB (`sahaaya_db_<user_id>`) + `outbox`.
  - Push (`POST /api/sync`) sends batches of up to 50 in parent-first order (`households` -> `patients` -> `visits` -> `follow_ups` -> `referrals` -> `education_activities`), deduplicated by `op_id` in `sync_log`.
  - Conflicts use last-write-wins by `updated_at`; stale updates are rejected with `STALE_UPDATE` and return the newer `server_record`.
  - Pull (`GET /api/changes?since_seq=N`) uses a monotonic PostgreSQL sequence (`server_seq`) so client clock skew cannot miss updates.
  - Connectivity is confirmed via `GET /api/health` (not `navigator.onLine` alone). Note: Safari lacks Background Sync (`SyncManager`), so SAHAAYA falls back to app-start, `online` event, 30s polling, and manual **Sync now**.
- **Service Worker**: `frontend/tools/build_precache.py` generates the versioned precache list in `frontend/service-worker.js`. When a new version installs, the app shows a toast prompting to reload.

---

## Setup & Run (Beginner-Friendly)

### Option A: With Docker (Recommended)

1. **Start PostgreSQL and Mailpit:**
   ```bash
   docker compose up -d
   ```
   - Mailpit Web UI (to read login codes): **http://localhost:8025**

2. **Configure & start the Backend (`http://localhost:5000`):**

   **Windows (PowerShell):**
   ```powershell
   cd backend
   copy .env.example .env
   python -m venv ..\.venv
   ..\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python run.py
   ```

   **macOS / Linux:**
   ```bash
   cd backend
   cp .env.example .env
   python3 -m venv ../.venv
   source ../.venv/bin/activate
   pip install -r requirements.txt
   python run.py
   ```

3. **Start the Frontend (`http://localhost:5173`) in a second terminal:**
   ```bash
   cd frontend
   python serve.py
   ```

4. Open **http://localhost:5173**, enter your email, and read the 6-digit code in Mailpit (**http://localhost:8025**).

### Option B: No-Docker Alternative (Local PostgreSQL + Real SMTP)
1. Install PostgreSQL 16+ locally and create databases `sahaaya` and `sahaaya_test` with user `sahaaya`.
2. In `backend/.env`, set `DATABASE_URL`, `TEST_DATABASE_URL`, and SMTP settings (see the Gmail App Password example in `backend/.env.example`).
3. For local testing without SMTP, you may temporarily set `DEV_PRINT_OTP=true` with `FLASK_ENV=development` (must remain `false` in any real deployment).

---

## Running Tests

```bash
# JS unit tests (no DB required)
node --test frontend/tests/test_frontend.mjs

# Backend pytest suite (requires Postgres + Mailpit running)
pytest backend/tests/test_backend.py -v

# Playwright E2E suite (requires Postgres + Mailpit running)
pytest frontend/tests/test_e2e.py -v
```

---

## Privacy & Security
- **Email storage**: User email addresses are stored in PostgreSQL `users` for passwordless OTP login.
- **SMTP visibility**: The SMTP provider sees the recipient email address and the 6-digit login code. Patient, household, visit, or follow-up data is **never** sent by email.
- **Local storage**: IndexedDB in the browser is unencrypted at rest on the device, though namespaced per signed-in user ID.
- **Session tokens**: Stored as bearer tokens in `localStorage`; XSS risk is mitigated by strict CSP (`default-src 'self'`) and escaped DOM rendering (`textContent` only, no `innerHTML`).
- **Production requirements**: A real clinical/community deployment would require device-level encryption at rest, MFA/device binding, immutable audit logs, and documented patient consent.

## Known Limitations
- Safari does not support the Background Sync API; syncing relies on foreground triggers (app launch, `online` event, 30s interval, manual Sync now).
- Referrals, Education, and Reports screens remain placeholders until Phase 3 (though their database tables and sync endpoints are already active).
