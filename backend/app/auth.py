import hashlib
import hmac
import re
import secrets
import smtplib
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from functools import wraps

from flask import Blueprint, current_app, g, jsonify, request
from app.db import get_pool

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

_EMAIL_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")
_CODE_RE = re.compile(r"^\d{6}$")

OTP_TTL_MINUTES = 10
OTP_MAX_ATTEMPTS = 5
RATE_LIMIT_WINDOW_MINUTES = 15
RATE_LIMIT_MAX_EMAIL = 3
RATE_LIMIT_MAX_IP = 10
SESSION_TTL_DAYS = 30


def _normalise_email(raw: str) -> str:
    return (raw or "").strip().lower()


def _email_domain_hash(email: str) -> str:
    domain = email.split("@", 1)[1] if "@" in email else "unknown"
    digest = hashlib.sha256(email.encode("utf-8")).hexdigest()[:8]
    return f"{digest}@{domain}"


def _hash_otp(email: str, code: str) -> str:
    secret = current_app.config["OTP_HMAC_SECRET"].encode("utf-8")
    msg = f"{email}:{code}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _client_ip() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.remote_addr or "unknown")[:64]


def _send_otp_email(to_email: str, code: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = "Your SAHAAYA sign-in code"
    msg["From"] = current_app.config["MAIL_FROM"]
    msg["To"] = to_email
    msg.set_content(
        f"Your SAHAAYA verification code is: {code}\n\n"
        f"This code expires in {OTP_TTL_MINUTES} minutes.\n"
        "If you did not request this code, you can ignore this email.\n"
    )

    host = current_app.config["SMTP_HOST"]
    port = current_app.config["SMTP_PORT"]
    user = current_app.config["SMTP_USER"]
    password = current_app.config["SMTP_PASSWORD"]
    use_ssl = current_app.config["SMTP_SSL"]
    use_starttls = current_app.config["SMTP_STARTTLS"]

    if use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=10) as smtp:
            if user and password:
                smtp.login(user, password)
            smtp.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=10) as smtp:
            if use_starttls:
                smtp.starttls()
            if user and password:
                smtp.login(user, password)
            smtp.send_message(msg)


def authenticate_bearer_token(token: str):
    """Validate bearer token and return user/session dict or None."""
    if not token:
        return None
    token_hash = _hash_token(token)
    pool = get_pool()
    now = datetime.now(timezone.utc)
    new_expiry = now + timedelta(days=SESSION_TTL_DAYS)

    with pool.connection() as conn:
        row = conn.execute(
            """
            SELECT s.id AS session_id, s.user_id, s.expires_at, u.email
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = %s
              AND s.revoked_at IS NULL
              AND s.expires_at > %s
            """,
            (token_hash, now),
        ).fetchone()
        if not row:
            return None

        # Sliding 30-day expiry
        with conn.transaction():
            conn.execute(
                "UPDATE sessions SET expires_at = %s WHERE id = %s",
                (new_expiry, row["session_id"]),
            )

        return {
            "id": str(row["user_id"]),
            "email": row["email"],
            "session_id": str(row["session_id"]),
        }


def require_auth(fn):
    """Protect an API endpoint with Authorization: Bearer <token>."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Authentication required", "code": "UNAUTHORIZED"}), 401
        token = auth_header[7:].strip()
        user = authenticate_bearer_token(token)
        if not user:
            return jsonify({"error": "Invalid or expired session", "code": "UNAUTHORIZED"}), 401
        g.current_user = user
        return fn(*args, **kwargs)

    return wrapper


@auth_bp.route("/request-code", methods=["POST"])
def request_code():
    data = request.get_json(silent=True) or {}
    email = _normalise_email(data.get("email", ""))
    if not _EMAIL_RE.match(email) or len(email) > 254:
        return jsonify({"error": "Enter a valid email address."}), 400

    allowed_domains = current_app.config.get("ALLOWED_EMAIL_DOMAINS") or []
    if allowed_domains:
        domain = email.split("@", 1)[1]
        if domain not in allowed_domains:
            return jsonify({"error": "Email domain is not permitted."}), 403

    ip = _client_ip()
    now = datetime.now(timezone.utc)
    window_start = now - timedelta(minutes=RATE_LIMIT_WINDOW_MINUTES)
    pool = get_pool()

    with pool.connection() as conn:
        email_count = conn.execute(
            """
            SELECT COUNT(*) AS c FROM otp_codes
            WHERE email = %s AND created_at >= %s
            """,
            (email, window_start),
        ).fetchone()["c"]
        if email_count >= RATE_LIMIT_MAX_EMAIL:
            return (
                jsonify(
                    {
                        "error": "Too many code requests for this email. Try again in 15 minutes.",
                        "code": "RATE_LIMITED",
                    }
                ),
                429,
            )

        ip_count = conn.execute(
            """
            SELECT COUNT(*) AS c FROM otp_codes
            WHERE request_ip = %s AND created_at >= %s
            """,
            (ip, window_start),
        ).fetchone()["c"]
        if ip_count >= RATE_LIMIT_MAX_IP:
            return (
                jsonify(
                    {
                        "error": "Too many code requests from this network. Try again later.",
                        "code": "RATE_LIMITED",
                    }
                ),
                429,
            )

        code = f"{secrets.randbelow(1_000_000):06d}"
        code_hash = _hash_otp(email, code)
        expires_at = now + timedelta(minutes=OTP_TTL_MINUTES)

        with conn.transaction():
            conn.execute(
                """
                INSERT INTO otp_codes (id, email, code_hash, attempts, expires_at, request_ip, created_at)
                VALUES (%s, %s, %s, 0, %s, %s, %s)
                """,
                (str(uuid.uuid4()), email, code_hash, expires_at, ip, now),
            )

    dev_print = (
        current_app.config.get("DEV_PRINT_OTP", False)
        and current_app.config.get("FLASK_ENV") == "development"
    )
    if dev_print:
        print(f"[DEV_PRINT_OTP] { _email_domain_hash(email) } -> {code}", flush=True)

    try:
        _send_otp_email(email, code)
    except Exception as err:
        current_app.logger.error(
            "SMTP_SEND_FAILED err=%s target=%s",
            type(err).__name__,
            _email_domain_hash(email),
        )
        if not dev_print:
            return (
                jsonify(
                    {
                        "error": "Unable to send verification email right now. Please try again shortly.",
                        "code": "SMTP_UNAVAILABLE",
                    }
                ),
                503,
            )

    # Generic response regardless of whether user existed before
    return (
        jsonify(
            {
                "message": "If the email address is valid, a 6-digit sign-in code has been sent.",
                "expires_in_seconds": OTP_TTL_MINUTES * 60,
            }
        ),
        200,
    )


@auth_bp.route("/verify", methods=["POST"])
def verify_code():
    data = request.get_json(silent=True) or {}
    email = _normalise_email(data.get("email", ""))
    code = str(data.get("code", "")).strip()

    if not _EMAIL_RE.match(email) or not _CODE_RE.match(code):
        return jsonify({"error": "Invalid email or 6-digit code."}), 400

    now = datetime.now(timezone.utc)
    pool = get_pool()

    with pool.connection() as conn:
        otp_row = conn.execute(
            """
            SELECT id, code_hash, attempts, expires_at, used_at, invalidated
            FROM otp_codes
            WHERE email = %s
              AND used_at IS NULL
              AND invalidated = FALSE
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (email,),
        ).fetchone()

        if not otp_row:
            return jsonify({"error": "Invalid or expired verification code."}), 401

        if otp_row["expires_at"] <= now:
            with conn.transaction():
                conn.execute(
                    "UPDATE otp_codes SET invalidated = TRUE WHERE id = %s",
                    (otp_row["id"],),
                )
            return jsonify({"error": "Verification code has expired. Request a new one."}), 401

        expected_hash = _hash_otp(email, code)
        if not hmac.compare_digest(otp_row["code_hash"], expected_hash):
            new_attempts = otp_row["attempts"] + 1
            should_invalidate = new_attempts >= OTP_MAX_ATTEMPTS
            with conn.transaction():
                conn.execute(
                    """
                    UPDATE otp_codes
                    SET attempts = %s, invalidated = %s
                    WHERE id = %s
                    """,
                    (new_attempts, should_invalidate, otp_row["id"]),
                )
            if should_invalidate:
                return (
                    jsonify(
                        {
                            "error": "Too many incorrect attempts. Please request a new code.",
                            "code": "CODE_INVALIDATED",
                        }
                    ),
                    401,
                )
            return jsonify({"error": "Incorrect verification code."}), 401

        # Valid code: mark used, upsert user, issue session token
        token = secrets.token_urlsafe(32)
        token_hash = _hash_token(token)
        session_expires = now + timedelta(days=SESSION_TTL_DAYS)

        with conn.transaction():
            conn.execute(
                "UPDATE otp_codes SET used_at = %s WHERE id = %s",
                (now, otp_row["id"]),
            )
            conn.execute(
                """
                INSERT INTO users (id, email, created_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (email) DO NOTHING
                """,
                (str(uuid.uuid4()), email, now),
            )
            user_row = conn.execute(
                "SELECT id, email FROM users WHERE email = %s",
                (email,),
            ).fetchone()
            conn.execute(
                """
                INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
                VALUES (%s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_row["id"], token_hash, session_expires, now),
            )

    return (
        jsonify(
            {
                "token": token,
                "user": {
                    "id": str(user_row["id"]),
                    "email": user_row["email"],
                },
            }
        ),
        200,
    )


@auth_bp.route("/logout", methods=["POST"])
@require_auth
def logout():
    pool = get_pool()
    now = datetime.now(timezone.utc)
    with pool.connection() as conn:
        with conn.transaction():
            conn.execute(
                "UPDATE sessions SET revoked_at = %s WHERE id = %s",
                (now, g.current_user["session_id"]),
            )
    return jsonify({"status": "logged_out"}), 200


@auth_bp.route("/me", methods=["GET"])
@require_auth
def me():
    return jsonify({"user": {"id": g.current_user["id"], "email": g.current_user["email"]}}), 200
