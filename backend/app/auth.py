import hashlib
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from functools import wraps

from flask import Blueprint, current_app, g, jsonify, request
from app.db import get_pool

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

_EMAIL_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")
SESSION_TTL_DAYS = 30


def _normalise_email(raw: str) -> str:
    return (raw or "").strip().lower()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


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


@auth_bp.route("/login", methods=["POST"])
def login():
    """Sign in directly with email (no 6-digit OTP code)."""
    data = request.get_json(silent=True) or {}
    email = _normalise_email(data.get("email", ""))
    if not _EMAIL_RE.match(email) or len(email) > 254:
        return jsonify({"error": "Enter a valid email address."}), 400

    allowed_domains = current_app.config.get("ALLOWED_EMAIL_DOMAINS") or []
    if allowed_domains:
        domain = email.split("@", 1)[1]
        if domain not in allowed_domains:
            return jsonify({"error": "Email domain is not permitted."}), 403

    now = datetime.now(timezone.utc)
    token = secrets.token_urlsafe(32)
    token_hash = _hash_token(token)
    session_expires = now + timedelta(days=SESSION_TTL_DAYS)
    pool = get_pool()

    with pool.connection() as conn:
        with conn.transaction():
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
