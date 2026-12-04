import sys
from pathlib import Path
import pytest
import psycopg

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import create_app
from config import TestingConfig


@pytest.fixture(scope="session")
def pg_app():
    """Create Flask app against TEST_DATABASE_URL with clean schema per test session."""
    db_url = TestingConfig.DATABASE_URL
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")

    app = create_app(TestingConfig)
    yield app


@pytest.fixture()
def client(pg_app):
    """Truncate tables between tests and yield a Flask test client."""
    pool = pg_app.extensions["pg_pool"]
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                """
                TRUNCATE TABLE
                    sync_log,
                    education_activities,
                    referrals,
                    follow_ups,
                    visits,
                    patients,
                    households,
                    sessions,
                    otp_codes,
                    users
                RESTART IDENTITY CASCADE
                """
            )
    with pg_app.test_client() as test_client:
        yield test_client
