# SAHAAYA — Community Health Field Companion (Phase 3)

Built by **DELULU CODERS** for IEEE TechSage 2026 (Digital Health & Accessibility).

## Features
- **Separate Portals**: User Login (`#/login` for ASHA / Public users) and Admin Login (`#/admin-login` for Supervisors).
- **Field Care**: Households (`HH-xxxx`), Patients (timeline), Visits (auto-creates Education activities), Follow-ups.
- **Issues & Escalations**: Record assistive device/service issues with EXIF-stripped JPEG photos, deterministic auto-written letters (patient name withheld by default), explicit consent gate, offline submission, exactly-once SMTP dispatch to allowlisted authorities, escalation levels 1–4, authority response logging, and patient-confirmed resolution.
- **Referrals & Education**: Referral status-history timelines and health education logs.
- **Reports & Accessibility**: Offline date-range reports, formula-safe CSV export, printable views, text-size (100/125/150%), high-contrast mode, `prefers-reduced-motion`, 4-item mobile bottom nav + More sheet.

## Issue Lifecycle & Dispatch Flow

```mermaid
flowchart LR
    Draft["Draft\n(Offline OK)"] -->|"Consent + Submit"| Queued["Submitted\n(Outbox + Blob + Dispatch Queue)"]
    Queued -->|"1. Sync Metadata\n2. Upload JPEG Blob\n3. POST /dispatch"| Sent["Sent to Authority\n(dispatch_log)"]
    Sent -->|"Worker logs reply"| Ack["Acknowledged / In Progress"]
    Sent -->|"Review overdue"| Esc["Escalate Level 2-4\n(New Dispatch)"]
    Esc --> Ack
    Ack -->|"Resolution note +\nPatient confirmed"| Res["Resolved\n(Can reopen with note)"]
```

## Setup & Run (Windows / macOS / Linux)

1. **Backend (`http://127.0.0.1:5000`)**:
   ```bash
   cd backend
   cp .env.example .env
   python -m venv ../.venv
   # Windows: ..\.venv\Scripts\Activate.ps1 | macOS/Linux: source ../.venv/bin/activate
   pip install -r requirements.txt
   flask --app run.py db upgrade
   flask --app run.py seed
   python run.py
   ```
   - Demo accounts (password `password123`):
     - User Login: `asha1@sahaaya.org`, `asha2@sahaaya.org`, `public@sahaaya.org`
     - Admin Login: `supervisor@sahaaya.org`

2. **Frontend (`http://localhost:5173`)** in a second terminal:
   ```bash
   cd frontend
   python serve.py
   ```

## Configuring Authorities
Edit `backend/config/authorities.json` (levels 1–4, `@sahaaya-demo.test` for demo). Restart the backend to reload active authorities. Clients can never supply an arbitrary email address; dispatch recipients come strictly from this table.

## Running Tests
```bash
# Backend API & RBAC & dispatch tests
pytest backend/tests/test_backend.py -v

# Frontend JS unit tests
node --test frontend/tests/test_frontend.mjs

# End-to-end Playwright Chromium test (includes EXIF stripping & SMTP capture)
pytest frontend/tests/test_e2e.py -v
```

## Honest Limitations
- No real government portal integration; authority contacts in `authorities.json` are fictional `@sahaaya-demo.test` addresses.
- SMTP email is not end-to-end encrypted and confirms hand-off to the mail server (`Sent`), not final inbox delivery.
- Inbound email parsing is not built; health workers record authority replies manually.
- Attachment blobs are stored in SQLite (`attachment_blobs`) for the prototype; production should use encrypted object storage.
- Browser IndexedDB is unencrypted at rest on the device; multi-device concurrency uses last-write-wins + server-side status transition validation.
