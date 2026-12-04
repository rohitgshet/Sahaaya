import json
import re
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.auth import _hash_otp, _hash_token


def _create_user_session(pg_app, email: str) -> tuple[str, str]:
    """Helper to insert a user + active session directly for non-SMTP tests."""
    pool = pg_app.extensions["pg_pool"]
    user_id = str(uuid.uuid4())
    token = f"tok-{uuid.uuid4()}"
    token_hash = _hash_token(token)
    expires = datetime.now(timezone.utc) + timedelta(days=30)
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                "INSERT INTO users (id, email) VALUES (%s, %s)",
                (user_id, email),
            )
            conn.execute(
                "INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (%s, %s, %s, %s)",
                (str(uuid.uuid4()), user_id, token_hash, expires),
            )
    return user_id, token


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.get_json()["status"] == "ok"


def test_protected_routes_require_auth(client):
    for method, path in [
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/logout"),
        ("POST", "/api/demo/seed"),
        ("GET", "/api/changes?since_seq=0"),
        ("POST", "/api/sync"),
    ]:
        resp = client.open(path, method=method)
        assert resp.status_code == 401, f"{method} {path} did not return 401"


def test_otp_smtp_delivery_via_mailpit_and_login_flow(client):
    email = f"worker-{uuid.uuid4().hex[:6]}@example.org"
    resp = client.post("/api/auth/request-code", json={"email": email})
    assert resp.status_code == 200
    assert "6-digit" in resp.get_json()["message"]

    # Read delivered message from Mailpit HTTP API
    with urllib.request.urlopen("http://localhost:8025/api/v1/messages") as r:
        data = json.loads(r.read().decode("utf-8"))

    matching = [
        m for m in data.get("messages", [])
        if any(email in addr.get("Address", "") for addr in m.get("To", []))
    ]
    assert matching, "Expected OTP email in Mailpit"
    msg_id = matching[0]["ID"]
    with urllib.request.urlopen(f"http://localhost:8025/api/v1/message/{msg_id}") as r:
        msg_detail = json.loads(r.read().decode("utf-8"))

    match = re.search(r"\b(\d{6})\b", msg_detail.get("Text", ""))
    assert match, "6-digit OTP not found in Mailpit email body"
    code = match.group(1)

    # Verify succeeds
    v_resp = client.post("/api/auth/verify", json={"email": email, "code": code})
    assert v_resp.status_code == 200
    token = v_resp.get_json()["token"]
    assert v_resp.get_json()["user"]["email"] == email

    # Single use: reusing same code fails
    reuse_resp = client.post("/api/auth/verify", json={"email": email, "code": code})
    assert reuse_resp.status_code == 401

    # /api/auth/me works, logout revokes
    me_resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_resp.status_code == 200
    out_resp = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert out_resp.status_code == 200
    me_after = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me_after.status_code == 401


def test_otp_expiry_max_attempts_and_rate_limit(client, pg_app):
    email = "limits@example.org"
    pool = pg_app.extensions["pg_pool"]

    # Insert an expired OTP
    with pg_app.app_context():
        expired_hash = _hash_otp(email, "123456")
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                """
                INSERT INTO otp_codes (id, email, code_hash, attempts, expires_at)
                VALUES (%s, %s, %s, 0, %s)
                """,
                (str(uuid.uuid4()), email, expired_hash, datetime.now(timezone.utc) - timedelta(minutes=1)),
            )
    exp_resp = client.post("/api/auth/verify", json={"email": email, "code": "123456"})
    assert exp_resp.status_code == 401

    # Insert fresh OTP and test 5 wrong attempts invalidation
    with pg_app.app_context():
        valid_hash = _hash_otp(email, "654321")
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                """
                INSERT INTO otp_codes (id, email, code_hash, attempts, expires_at)
                VALUES (%s, %s, %s, 0, %s)
                """,
                (str(uuid.uuid4()), email, valid_hash, datetime.now(timezone.utc) + timedelta(minutes=10)),
            )
    for _ in range(5):
        r = client.post("/api/auth/verify", json={"email": email, "code": "000000"})
        assert r.status_code == 401
    # Even the right code now fails because code was invalidated after 5 attempts
    after_resp = client.post("/api/auth/verify", json={"email": email, "code": "654321"})
    assert after_resp.status_code == 401

    # Rate limit: 3 requests per 15 min per email
    with patch("app.auth._send_otp_email", return_value=None):
        for i in range(3):
            ok_r = client.post("/api/auth/request-code", json={"email": "rl@example.org"})
            assert ok_r.status_code == 200
        blocked = client.post("/api/auth/request-code", json={"email": "rl@example.org"})
        assert blocked.status_code == 429


def test_smtp_failure_returns_503(client):
    with patch("app.auth._send_otp_email", side_effect=OSError("Connection refused")):
        resp = client.post("/api/auth/request-code", json={"email": "fail@example.org"})
        assert resp.status_code == 503
        assert resp.get_json()["code"] == "SMTP_UNAVAILABLE"


def test_seed_idempotent_and_tenant_isolation(client, pg_app):
    _, tok_a = _create_user_session(pg_app, "a@example.org")
    _, tok_b = _create_user_session(pg_app, "b@example.org")

    r1 = client.post("/api/demo/seed", headers={"Authorization": f"Bearer {tok_a}"})
    r2 = client.post("/api/demo/seed", headers={"Authorization": f"Bearer {tok_a}"})
    assert r1.status_code == 200 and r2.status_code == 200

    ch_a = client.get("/api/changes?since_seq=0", headers={"Authorization": f"Bearer {tok_a}"}).get_json()
    assert len(ch_a["changes"]["households"]) == 6
    assert len(ch_a["changes"]["patients"]) == 12

    # User B sees 0 records
    ch_b = client.get("/api/changes?since_seq=0", headers={"Authorization": f"Bearer {tok_b}"}).get_json()
    assert len(ch_b["changes"]["households"]) == 0

    # User B cannot overwrite User A's household even by guessing its UUID
    hh_a = ch_a["changes"]["households"][0]
    sync_b = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "households",
                    "record_id": hh_a["id"],
                    "operation": "update",
                    "payload": {**hh_a, "head_name": "Hijacked", "updated_at": "2099-01-01T00:00:00Z"},
                }
            ]
        },
    )
    assert sync_b.status_code == 200
    assert sync_b.get_json()["results"][0]["status"] == "rejected"
    assert sync_b.get_json()["results"][0]["reason"] == "FORBIDDEN_RECORD"


def test_sync_idempotency_lww_parent_order_and_partial_errors(client, pg_app):
    _, tok = _create_user_session(pg_app, "sync@example.org")
    hh_id = str(uuid.uuid4())
    pt_id = str(uuid.uuid4())
    op1 = str(uuid.uuid4())
    op2 = str(uuid.uuid4())
    op_bad = str(uuid.uuid4())

    # Child appears before parent in JSON, plus one bad FK record
    batch = {
        "changes": [
            {
                "op_id": op2,
                "entity": "patients",
                "record_id": pt_id,
                "operation": "create",
                "payload": {
                    "household_id": hh_id,
                    "full_name": "Child First",
                    "age": 12,
                    "created_at": "2026-12-04T10:00:00Z",
                    "updated_at": "2026-12-04T10:00:00Z",
                },
            },
            {
                "op_id": op1,
                "entity": "households",
                "record_id": hh_id,
                "operation": "create",
                "payload": {
                    "household_code": "HH-0100",
                    "head_name": "Parent Second",
                    "village": "Testpur",
                    "member_count": 3,
                    "created_at": "2026-12-04T10:00:00Z",
                    "updated_at": "2026-12-04T10:00:00Z",
                },
            },
            {
                "op_id": op_bad,
                "entity": "patients",
                "record_id": str(uuid.uuid4()),
                "operation": "create",
                "payload": {
                    "household_id": str(uuid.uuid4()),
                    "full_name": "Bad FK",
                    "age": 20,
                    "created_at": "2026-12-04T10:00:00Z",
                    "updated_at": "2026-12-04T10:00:00Z",
                },
            },
        ]
    }

    r1 = client.post("/api/sync", headers={"Authorization": f"Bearer {tok}"}, json=batch)
    assert r1.status_code == 200
    by_op = {x["op_id"]: x for x in r1.get_json()["results"]}
    assert by_op[op1]["status"] == "applied"
    assert by_op[op2]["status"] == "applied"
    assert by_op[op_bad]["status"] == "rejected"

    # Same batch twice -> skipped
    r2 = client.post("/api/sync", headers={"Authorization": f"Bearer {tok}"}, json=batch)
    by_op2 = {x["op_id"]: x for x in r2.get_json()["results"]}
    assert by_op2[op1]["status"] == "skipped"
    assert by_op2[op2]["status"] == "skipped"

    # Stale update rejected with server_record returned
    stale = client.post(
        "/api/sync",
        headers={"Authorization": f"Bearer {tok}"},
        json={
            "changes": [
                {
                    "op_id": str(uuid.uuid4()),
                    "entity": "households",
                    "record_id": hh_id,
                    "operation": "update",
                    "payload": {
                        "household_code": "HH-0100",
                        "head_name": "Old Name",
                        "village": "Testpur",
                        "member_count": 3,
                        "created_at": "2026-12-04T10:00:00Z",
                        "updated_at": "2026-12-04T09:00:00Z",
                    },
                }
            ]
        },
    )
    res_stale = stale.get_json()["results"][0]
    assert res_stale["status"] == "rejected"
    assert res_stale["reason"] == "STALE_UPDATE"
    assert res_stale["server_record"]["head_name"] == "Parent Second"
