import sqlite3
import tempfile
from pathlib import Path
import pytest

from app import create_app
from app.db import connect_db, init_db
from app.seed import seed_database
from config import TestingConfig


@pytest.fixture()
def temp_db_path():
    with tempfile.TemporaryDirectory() as tmpdir:
        yield str(Path(tmpdir) / "test_sahaaya.db")


@pytest.fixture()
def client(temp_db_path):
    class LocalTestConfig(TestingConfig):
        DATABASE_PATH = temp_db_path
        AUTO_SEED = True

    app = create_app(LocalTestConfig)
    with app.test_client() as test_client:
        yield test_client


def test_schema_creates_all_tables(temp_db_path):
    init_db(temp_db_path)
    conn = connect_db(temp_db_path)
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        table_names = {r["name"] for r in rows}
        expected = {
            "households",
            "patients",
            "visits",
            "follow_ups",
            "referrals",
            "education_activities",
            "sync_log",
        }
        assert expected.issubset(table_names)
    finally:
        conn.close()


def test_foreign_key_enforcement(temp_db_path):
    init_db(temp_db_path)
    conn = connect_db(temp_db_path)
    try:
        fk = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
        assert fk == 1
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO patients (id, household_id, full_name, age, created_at, updated_at)
                VALUES ('pt-bad', 'nonexistent-hh', 'Test Person', 25, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
                """
            )
    finally:
        conn.close()


def test_seed_loads_and_is_idempotent(temp_db_path):
    init_db(temp_db_path)
    seed_database(temp_db_path)
    seed_database(temp_db_path)

    conn = connect_db(temp_db_path)
    try:
        assert conn.execute("SELECT COUNT(*) FROM households").fetchone()[0] == 6
        assert conn.execute("SELECT COUNT(*) FROM patients").fetchone()[0] == 12
        assert conn.execute("SELECT COUNT(*) FROM visits").fetchone()[0] == 15
        assert conn.execute("SELECT COUNT(*) FROM follow_ups").fetchone()[0] == 10
        assert conn.execute("SELECT COUNT(*) FROM referrals").fetchone()[0] == 3
        assert conn.execute("SELECT COUNT(*) FROM education_activities").fetchone()[0] == 3
    finally:
        conn.close()


def test_health_and_security_headers(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["status"] == "ok"
    assert data["phase"] == 1
    assert resp.headers.get("Content-Security-Policy") == "default-src 'self'"
    assert resp.headers.get("X-Content-Type-Options") == "nosniff"
    assert resp.headers.get("Referrer-Policy") == "no-referrer"


def test_changes_returns_seeded_data_and_respects_since(client):
    resp_all = client.get("/api/changes?since=0")
    assert resp_all.status_code == 200
    body = resp_all.get_json()
    changes = body["changes"]
    assert len(changes["households"]) == 6
    assert len(changes["patients"]) == 12
    assert len(changes["visits"]) == 15
    assert len(changes["follow_ups"]) == 10
    assert len(changes["referrals"]) == 3
    assert len(changes["education_activities"]) == 3

    resp_future = client.get("/api/changes?since=2099-01-01T00:00:00Z")
    assert resp_future.status_code == 200
    future_changes = resp_future.get_json()["changes"]
    for entity, items in future_changes.items():
        assert items == [], f"Expected empty {entity} for future since"


def test_bad_input_returns_json_errors(client):
    resp_bad_since = client.get("/api/changes?since=not-a-timestamp")
    assert resp_bad_since.status_code == 400
    assert "error" in resp_bad_since.get_json()

    resp_404 = client.get("/api/does-not-exist")
    assert resp_404.status_code == 404
    assert "error" in resp_404.get_json()

    resp_405 = client.post("/api/health")
    assert resp_405.status_code == 405
    assert "error" in resp_405.get_json()
