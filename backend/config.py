import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _parse_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


class Config:
    """Base configuration for SAHAAYA backend API."""

    FLASK_ENV = os.environ.get("FLASK_ENV", "development")
    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-sahaaya-secret-key")
    OTP_HMAC_SECRET = os.environ.get("OTP_HMAC_SECRET", "dev-sahaaya-otp-hmac-secret")

    DATABASE_URL = os.environ.get(
        "DATABASE_URL",
        "postgresql://sahaaya:sahaaya_dev_password@localhost:5432/sahaaya",
    )

    CORS_ALLOWED_ORIGINS = _parse_csv(
        os.environ.get(
            "CORS_ALLOWED_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173",
        )
    )
    ALLOWED_EMAIL_DOMAINS = [
        d.lower() for d in _parse_csv(os.environ.get("ALLOWED_EMAIL_DOMAINS", ""))
    ]

    SMTP_HOST = os.environ.get("SMTP_HOST", "localhost")
    SMTP_PORT = int(os.environ.get("SMTP_PORT", "1025"))
    SMTP_USER = os.environ.get("SMTP_USER", "")
    SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
    SMTP_STARTTLS = os.environ.get("SMTP_STARTTLS", "false").lower() == "true"
    SMTP_SSL = os.environ.get("SMTP_SSL", "false").lower() == "true"
    MAIL_FROM = os.environ.get("MAIL_FROM", "no-reply@sahaaya.local")

    DEV_PRINT_OTP = os.environ.get("DEV_PRINT_OTP", "false").lower() == "true"
    JSON_SORT_KEYS = False


class TestingConfig(Config):
    """Configuration for pytest runs against separate test Postgres DB."""

    TESTING = True
    FLASK_ENV = "testing"
    DATABASE_URL = os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql://sahaaya:sahaaya_dev_password@localhost:5432/sahaaya_test",
    )
    DEV_PRINT_OTP = False
