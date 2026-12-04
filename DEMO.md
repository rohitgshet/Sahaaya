# SAHAAYA Phase 2 — Offline & Sync Demo Guide

1. **Start infrastructure**: `docker compose up -d` (Postgres on `5432`, Mailpit SMTP on `1025`, Mailpit Web UI on `http://localhost:8025`).
2. **Start backend**: `cd backend && python run.py` (runs at `http://localhost:5000`).
3. **Start frontend**: `cd frontend && python serve.py` (runs at `http://localhost:5173`).
4. **Sign in**:
   - Open `http://localhost:5173`
   - Enter any email (e.g. `asha@example.org`) and click **Send 6-digit code**.
   - Open Mailpit at `http://localhost:8025` to read the 6-digit code, then enter it to sign in.
   - Click **Load demo data** on the dashboard.
5. **Test offline mode**:
   - Open Browser DevTools -> Network -> **Offline** (or disconnect Wi-Fi).
   - Reload the page (`Ctrl+R`): the Service Worker serves the app shell from cache and IndexedDB loads all records immediately.
   - Record a visit, edit a patient, or mark a follow-up done: the header badge updates to **Offline (N)** where `N` is the pending outbox count.
6. **Test auto-sync & failure recovery**:
   - Switch Network back to **Online**: the badge transitions **Syncing** -> **Synced**.
   - Stop the backend (`Ctrl+C` in backend terminal) and click **Sync now** in **Settings & Sync**: badge shows **Sync failed** with zero local data loss.
   - Restart the backend (`python run.py`) and click **Sync now** (or wait up to 30s): all pending changes sync cleanly.
