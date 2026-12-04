import os
from datetime import timedelta
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")
IS_VERCEL = bool(os.environ.get("VERCEL"))


class Config:
    """Base configuration for SAHAAYA Flask API."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-sahaaya-secret-key-at-least-32-bytes")
    JWT_SECRET_KEY = os.environ.get(
        "JWT_SECRET_KEY", "dev-sahaaya-jwt-secret-key-at-least-32-bytes"
    )
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(days=7)

    _default_db = (
        "sqlite:////tmp/sahaaya.db"
        if IS_VERCEL
        else f"sqlite:///{(BACKEND_DIR / 'instance' / 'sahaaya.db').as_posix()}"
    )
    SQLALCHEMY_DATABASE_URI = os.environ.get("DATABASE_URL", _default_db)
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    UPLOAD_FOLDER = (
        "/tmp/sahaaya_uploads" if IS_VERCEL else str(BACKEND_DIR / "uploads")
    )
    MAX_CONTENT_LENGTH = int(os.environ.get("MAX_CONTENT_LENGTH", str(15 * 1024 * 1024)))
    AUTHORITIES_PATH = os.environ.get(
        "AUTHORITIES_PATH", str(BACKEND_DIR / "config" / "authorities.json")
    )

    CORS_ORIGINS = [
        o.strip()
        for o in os.environ.get(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5000",
        ).split(",")
        if o.strip()
    ]

    # SMTP configuration for issue dispatches (Mailpit on localhost:1025 by default)
    SMTP_HOST = os.environ.get("SMTP_HOST", "localhost")
    SMTP_PORT = int(os.environ.get("SMTP_PORT", "1025"))
    SMTP_USER = os.environ.get("SMTP_USER", "")
    SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
    SMTP_STARTTLS = os.environ.get("SMTP_STARTTLS", "false").lower() == "true"
    SMTP_SSL = os.environ.get("SMTP_SSL", "false").lower() == "true"
    MAIL_FROM = os.environ.get("MAIL_FROM", "no-reply@sahaaya-demo.test")


class TestingConfig(Config):
    """Test configuration using an isolated in-memory SQLite database."""

    TESTING = True
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
