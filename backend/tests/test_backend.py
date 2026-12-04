import hashlib
import io
import uuid
from unittest.mock import patch
from PIL import Image

from app.models import Area, AshaAssignment, DispatchLog, Role, User


def _login(client, email: str, password: str = "password123", admin: bool = False) -> str:
    url = "/api/auth/admin/login" if admin else "/api/auth/login"
    r = client.post(url, json={"email": email, "password": password})
    assert r.status_code == 200, r.get_json()
    return r.get_json()["access_token"]


def _make_jpeg_bytes(color=(15, 118, 110)) -> tuple[bytes, str]:
    img = Image.new("RGB", (64, 64), color=color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=75)
    raw = buf.getvalue()
    return raw, hashlib.sha256(raw).hexdigest()


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.get_json()["status"] == "ok"


def test_seed_creates_roles_areas_and_users(app):
    with app.app_context():
        assert Role.query.count() == 3
        assert Area.query.count() == 4
        assert User.query.count() == 4
        assert AshaAssignment.query.count() == 3


def test_separate_user_and_admin_login(client):
    # ASHA cannot use admin login
    r_bad_admin = client.post(
        "/api/auth/admin/login",
        json={"email": "asha1@sahaaya.org", "password": "password123"},
    )
    assert r_bad_admin.status_code == 403

    # Supervisor cannot use regular user login
    r_bad_user = client.post(
        "/api/auth/login",
        json={"email": "supervisor@sahaaya.org", "password": "password123"},
    )
    assert r_bad_user.status_code == 403

    # Correct endpoints succeed
    tok_asha = _login(client, "asha1@sahaaya.org", admin=False)
    tok_sup = _login(client, "supervisor@sahaaya.org", admin=True)
    assert tok_asha and tok_sup


def test_register_always_assigns_public_role(client):
    resp = client.post(
        "/api/auth/register",
        json={
            "email": "citizen@example.org",
            "password": "mypassword",
            "full_name": "Citizen One",
            "role": "supervisor",
        },
    )
    assert resp.status_code == 201
    assert resp.get_json()["user"]["role"] == "public"


def test_authorities_and_demo_seed(client):
    tok = _login(client, "asha1@sahaaya.org")
    auth_r = client.get("/api/authorities", headers={"Authorization": f"Bearer {tok}"})
    assert auth_r.status_code == 200
    assert len(auth_r.get_json()["authorities"]) == 4

    seed_r = client.post("/api/demo/seed", headers={"Authorization": f"Bearer {tok}"})
    assert seed_r.status_code == 200

    ch = client.get("/api/changes?since_seq=0", headers={"Authorization": f"Bearer {tok}"}).get_json()
    assert len(ch["changes"]["issues"]) == 2
    assert len(ch["changes"]["attachments"]) == 2
    assert len(ch["changes"]["referrals"]) == 3
    assert len(ch["changes"]["referral_events"]) == 3
    assert len(ch["changes"]["education_activities"]) == 3


def test_attachments_validation_idempotency_and_isolation(client):
    tok_a = _login(client, "asha1@sahaaya.org")
    tok_b = _login(client, "asha2@sahaaya.org")

    hh_id = str(uuid.uuid4())
    iss_id = str(uuid.uuid4())
    att_id = str(uuid.uuid4())
    raw_jpg, sha = _make_jpeg_bytes()

    # Metadata-first rule
    r_no_meta = client.put(
        f"/api/attachments/{att_id}/content",
        headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
        data=raw_jpg,
    )
    assert r_no_meta.status_code == 409

    # Sync household + issue + attachment metadata
    sync_r = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "households",
                    "record_id": hh_id,
                    "operation": "create",
                    "payload": {
                        "household_code": "HH-0200",
                        "head_name": "Test Head",
                        "village": "Kesarwadi",
                        "member_count": 2,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T10:00:00Z",
                    },
                },
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "issues",
                    "record_id": iss_id,
                    "operation": "create",
                    "payload": {
                        "reference_no": "ISS-0200",
                        "household_id": hh_id,
                        "category": "assistive_device_damaged_or_lost",
                        "device_type": "hearing_aid",
                        "title": "Broken hearing aid",
                        "status": "draft",
                        "escalation_level": 1,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T10:00:00Z",
                    },
                },
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "attachments",
                    "record_id": att_id,
                    "operation": "create",
                    "payload": {
                        "issue_id": iss_id,
                        "kind": "evidence",
                        "mime": "image/jpeg",
                        "size_bytes": len(raw_jpg),
                        "sha256": sha,
                        "width": 64,
                        "height": 64,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T10:00:00Z",
                    },
                },
            ]
        },
    )
    assert all(x["status"] == "applied" for x in sync_r.get_json()["results"])

    # Wrong MIME / magic bytes -> 415
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/png", "X-Content-SHA256": sha},
            data=raw_jpg,
        ).status_code
        == 415
    )
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
            data=b"not a jpeg at all",
        ).status_code
        == 415
    )

    # Oversize -> 413
    big = b"\xff\xd8\xff" + b"0" * 1_600_000
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
            data=big,
        ).status_code
        == 413
    )

    # Hash mismatch -> 422
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": "0" * 64},
            data=raw_jpg,
        ).status_code
        == 422
    )

    # Valid upload -> 200, idempotent re-upload -> 200
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
            data=raw_jpg,
        ).status_code
        == 200
    )
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
            data=raw_jpg,
        ).status_code
        == 200
    )

    # Conflicting hash re-upload -> 409
    raw_jpg2, sha2 = _make_jpeg_bytes(color=(200, 10, 10))
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_a}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha2},
            data=raw_jpg2,
        ).status_code
        == 409
    )

    # User B cannot read or write User A's attachment -> 404
    assert (
        client.get(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_b}"},
        ).status_code
        == 404
    )
    assert (
        client.put(
            f"/api/attachments/{att_id}/content",
            headers={"Authorization": f"Bearer {tok_b}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
            data=raw_jpg,
        ).status_code
        == 404
    )


def test_issue_transitions_and_dispatch_idempotency_and_security(client, app):
    tok = _login(client, "asha1@sahaaya.org")
    hh_id = str(uuid.uuid4())
    iss_id = str(uuid.uuid4())
    att_id = str(uuid.uuid4())
    auth_id = "11111111-1111-4111-8111-111111111101"
    raw_jpg, sha = _make_jpeg_bytes()

    base_issue = {
        "reference_no": "ISS-0301",
        "household_id": hh_id,
        "category": "assistive_device_damaged_or_lost",
        "device_type": "hearing_aid",
        "title": "Cracked ear hook\r\nBcc: evil@attacker.test",
        "letter_text": "Beneficiary in HH-0301 needs a replacement ear hook.",
        "status": "draft",
        "escalation_level": 1,
        "authority_id": auth_id,
        "consent_to_share": False,
        "created_at": "2026-12-04T10:00:00Z",
        "updated_at": "2026-12-04T10:00:00Z",
    }

    client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "households",
                    "record_id": hh_id,
                    "operation": "create",
                    "payload": {
                        "household_code": "HH-0301",
                        "head_name": "Secret Patient Name",
                        "village": "Kesarwadi",
                        "member_count": 2,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T10:00:00Z",
                    },
                },
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "issues",
                    "record_id": iss_id,
                    "operation": "create",
                    "payload": base_issue,
                },
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "attachments",
                    "record_id": att_id,
                    "operation": "create",
                    "payload": {
                        "issue_id": iss_id,
                        "kind": "evidence",
                        "mime": "image/jpeg",
                        "size_bytes": len(raw_jpg),
                        "sha256": sha,
                        "width": 64,
                        "height": 64,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T10:00:00Z",
                    },
                },
            ]
        },
    )

    # Invalid transition draft -> resolved rejected
    bad_tr = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "issues",
                    "record_id": iss_id,
                    "operation": "update",
                    "payload": {**base_issue, "status": "resolved", "updated_at": "2026-12-04T10:01:00Z"},
                }
            ]
        },
    )
    assert "INVALID_STATUS_TRANSITION" in bad_tr.get_json()["results"][0]["reason"]

    # Valid transition draft -> submitted (without consent first)
    client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "issues",
                    "record_id": iss_id,
                    "operation": "update",
                    "payload": {**base_issue, "status": "submitted", "updated_at": "2026-12-04T10:02:00Z"},
                }
            ]
        },
    )

    # Dispatch fails without consent (422)
    op_disp = str(uuid.uuid4())
    r_noconsent = client.post(
        f"/api/issues/{iss_id}/dispatch",
        headers={"Authorization": f"Bearer {tok}"},
        json={"op_id": op_disp, "authority_id": auth_id, "kind": "initial"},
    )
    assert r_noconsent.status_code == 422

    # Add consent, still fails until blob is uploaded (409)
    client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "issues",
                    "record_id": iss_id,
                    "operation": "update",
                    "payload": {
                        **base_issue,
                        "status": "submitted",
                        "consent_to_share": True,
                        "consent_by": "patient",
                        "updated_at": "2026-12-04T10:03:00Z",
                    },
                }
            ]
        },
    )
    r_noblob = client.post(
        f"/api/issues/{iss_id}/dispatch",
        headers={"Authorization": f"Bearer {tok}"},
        json={"op_id": op_disp, "authority_id": auth_id, "kind": "initial"},
    )
    assert r_noblob.status_code == 409

    # Upload blob
    client.put(
        f"/api/attachments/{att_id}/content",
        headers={"Authorization": f"Bearer {tok}", "Content-Type": "image/jpeg", "X-Content-SHA256": sha},
        data=raw_jpg,
    )

    # Unknown authority rejected (422)
    r_bad_auth = client.post(
        f"/api/issues/{iss_id}/dispatch",
        headers={"Authorization": f"Bearer {tok}"},
        json={"op_id": op_disp, "authority_id": str(uuid.uuid4()), "kind": "initial"},
    )
    assert r_bad_auth.status_code == 422

    # SMTP failure -> state='failed', then retry with same op_id succeeds and sends ONCE
    with patch("app.issues._send_dispatch_email", side_effect=OSError("SMTP down")):
        r_fail = client.post(
            f"/api/issues/{iss_id}/dispatch",
            headers={"Authorization": f"Bearer {tok}"},
            json={"op_id": op_disp, "authority_id": auth_id, "kind": "initial"},
        )
        assert r_fail.status_code == 502
        assert r_fail.get_json()["dispatch"]["state"] == "failed"

    sent_msgs = []
    with patch("app.issues._send_dispatch_email", side_effect=lambda m: sent_msgs.append(m)):
        r_ok1 = client.post(
            f"/api/issues/{iss_id}/dispatch",
            headers={"Authorization": f"Bearer {tok}"},
            json={"op_id": op_disp, "authority_id": auth_id, "kind": "initial"},
        )
        r_ok2 = client.post(
            f"/api/issues/{iss_id}/dispatch",
            headers={"Authorization": f"Bearer {tok}"},
            json={"op_id": op_disp, "authority_id": auth_id, "kind": "initial"},
        )
        assert r_ok1.status_code == 200 and r_ok2.status_code == 200
        assert len(sent_msgs) == 1  # Exactly ONE email sent for replayed op_id

    msg = sent_msgs[0]
    assert msg["To"] == "supervisor-demo@sahaaya-demo.test"
    assert msg["Reply-To"] == "asha1@sahaaya.org"
    assert "Bcc" not in msg  # Header injection prevented
    assert "ISS-0301" in msg["Subject"]
    body_str = msg.get_body(preferencelist=("plain",)).get_content()
    assert "Secret Patient Name" not in body_str
    assert len(list(msg.iter_attachments())) == 1
