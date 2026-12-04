import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


class Config:
    """Base configuration for SAHAAYA."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-sahaaya-local-key")
    DATABASE_PATH = os.environ.get(
        "SAHAAYA_DB_PATH", str(BASE_DIR / "instance" / "sahaaya.db")
    )
    AUTO_SEED = os.environ.get("SAHAAYA_AUTO_SEED", "1") == "1"
    JSON_SORT_KEYS = False


class TestingConfig(Config):
    """Configuration for pytest runs."""

    TESTING = True
    AUTO_SEED = False
