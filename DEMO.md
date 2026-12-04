# SAHAAYA — 3-Minute Hearing-Aid Demo Script

## Demo Flow
1. **Sign in & Load Demo Data (0:00–0:30)**
   - Open `http://localhost:5173`, sign in via **User Login** (`asha1@sahaaya.org` / `password123`), and click **Load demo data**.
   - Point out the Dashboard: 6 households, 12 patients, 15 visits, 2 demo issues (`ISS-0001` resolved, `ISS-0002` review overdue).
2. **Capture Hearing-Aid Issue Offline (0:30–1:30)**
   - Open **Patients → Savitri Bai → Report an issue** (3 taps).
   - Select **Hearing aid** + **Broken**, attach a photo (note the privacy hint: *"Photograph the device only. Avoid faces..."* and automatic client-side EXIF/GPS stripping).
   - Point out the deterministic auto-written letter (withholds patient name by default).
   - Switch DevTools to **Offline**, check **Patient agreed to share**, and click **Submit & queue dispatch**. Reload the page offline — everything persists and the header shows **Offline (N)**.
3. **Sync, Escalate & Resolve (1:30–2:30)**
   - Switch back **Online** and click **Sync now** in Settings: records sync, JPEG uploads, and 1 email is dispatched (`Reply-To: asha1@sahaaya.org`).
   - Open the issue, log **Acknowledged**, then click **Escalate to Level 2** to send an escalation to the Level 2 authority.
   - Click **Mark resolved**, enter a resolution note, check **Patient confirmed the problem is solved**, and save.
4. **Reports & Offline CSV Export (2:30–3:00)**
   - Open **Reports**, show live offline issue/visit metrics, and click **Export Issues CSV**.

## Judging Criteria Mapping & Q&A
- **Admin burden**: Deterministic auto-written letter + one-flow case tracking eliminates manual paperwork.
- **Offline reliability**: Atomic IndexedDB + outbox + `op_id` idempotency guarantees exactly-once email dispatch.
- **Privacy**: Explicit consent gate, patient name withheld by default, canvas JPEG re-encoding strips EXIF GPS, allowlisted authorities only.
- **Workflow fit**: 3–4 taps from Patient to Issue; health worker bridges the patient and authority.
- **Q: "What if the authority never replies?"** → `review_date` surfaces overdue cases on the Dashboard's *Needs attention today* list for one-tap escalation to the next level.
- **Q: "Who verifies it was solved?"** → The **Mark resolved** flow requires a resolution note and explicit **Patient confirmed the problem is solved** confirmation.
