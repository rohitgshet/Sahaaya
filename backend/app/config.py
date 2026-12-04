import os
from datetime import timedelta
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")


class Config:
    """Base configuration for SAHAAYA Flask API."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-sahaaya-secret-key-at-least-32-bytes")
    JWT_SECRET_KEY = os.environ.get("JWT_SECRET_KEY", "dev-sahaaya-jwt-secret-key-at-least-32-bytes")
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(days=7)

    # SQLite by default; swap DATABASE_URL to postgresql://... later
    SQLALCHEMY_DATABASE_URI = os.environ.get(
        "DATABASE_URL",
        f"sqlite:///{(BACKEND_DIR / 'instance' / 'sahaaya.db').as_posix()}",
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    UPLOAD_FOLDER = str(BACKEND_DIR / "uploads")
    MAX_CONTENT_LENGTH = int(os.environ.get("MAX_CONTENT_LENGTH", str(15 * 1024 * 1024)))

    CORS_ORIGINS = [
        o.strip()
        for o in os.environ.get(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5000",
        ).split(",")
        if o.strip()
    ]


class TestingConfig(Config):
    """Test configuration using an isolated SQLite database."""

    TESTING = True
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
