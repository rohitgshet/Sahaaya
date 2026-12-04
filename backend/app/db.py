from pathlib import Path
from flask import current_app
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"


def create_pool(database_url: str) -> ConnectionPool:
    """Create a psycopg_pool ConnectionPool configured with dict_row."""
    return ConnectionPool(
        conninfo=database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row},
        open=True,
    )


def get_pool() -> ConnectionPool:
    """Return the application's PostgreSQL connection pool."""
    return current_app.extensions["pg_pool"]


def run_migrations(pool: ConnectionPool) -> list[str]:
    """Run pending SQL migrations in backend/migrations/ inside transactions."""
    applied_now: list[str] = []
    migration_files = sorted(MIGRATIONS_DIR.glob("*.sql"))

    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version TEXT PRIMARY KEY,
                    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )
                """
            )

        existing = {
            row["version"]
            for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }

        for path in migration_files:
            version = path.name
            if version in existing:
                continue
            sql = path.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(sql)
                conn.execute(
                    "INSERT INTO schema_migrations (version) VALUES (%s)",
                    (version,),
                )
            applied_now.append(version)

    return applied_now
