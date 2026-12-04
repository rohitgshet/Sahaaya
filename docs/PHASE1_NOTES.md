# SAHAAYA — Phase 1 Architecture Notes

> Note: `docs/MASTER_SPEC.md` was not present in the workspace at project start. This document records the Phase 1 design decisions derived directly from the Phase 1 engineering specification.

## Stack
- **Backend**: Python Flask app factory + SQLite (`PRAGMA foreign_keys=ON`), serving the single HTML shell, static assets, `/api/health`, and `/api/changes`.
- **Frontend**: Vanilla ES Modules (no build step, no frameworks, no external CDNs) + IndexedDB (`sahaaya_db`).
- **CSP**: `default-src 'self'` — all scripts and styles are external static files; SVG icons are constructed via `document.createElementNS`.

## Data & Sync Readiness
- All 7 tables (`households`, `patients`, `visits`, `follow_ups`, `referrals`, `education_activities`, `sync_log`) are defined in `app/schema.sql`.
- Every client-side write goes through `repo.js` in a **single IndexedDB transaction** updating both the entity store (with `sync_status: 'pending'`) and the `outbox` store (`{op_id, entity, record_id, operation, payload, attempts: 0, last_error: null}`).
- Phase 2 will add the Service Worker and outbox push sync without modifying screen modules.
