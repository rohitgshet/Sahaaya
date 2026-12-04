import re
from functools import wraps
from flask import Blueprint, jsonify, request
from flask_jwt_extended import (
    create_access_token,
    get_jwt_identity,
    jwt_required,
)
from app.models import Role, User, db

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

_EMAIL_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


def get_current_user() -> User | None:
    """Return the authenticated User row for the current JWT, or None."""
    user_id = get_jwt_identity()
    if not user_id:
        return None
    return db.session.get(User, user_id)


def require_roles(*allowed_roles: str):
    """Enforce JWT auth and check that the user's role is in allowed_roles."""

    def decorator(fn):
        @wraps(fn)
        @jwt_required()
        def wrapper(*args, **kwargs):
            user = get_current_user()
            if not user or not user.role:
                return jsonify({"error": "User not found"}), 401
            if allowed_roles and user.role.name not in allowed_roles:
                return jsonify({"error": "Forbidden for your role"}), 403
            return fn(*args, **kwargs)

        return wrapper

    return decorator


@auth_bp.route("/register", methods=["POST"])
def register():
    """Register a new public user account (always assigned the 'public' role)."""
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    full_name = (data.get("full_name") or "").strip()
    district = (data.get("district") or "Sahyadri").strip() or "Sahyadri"

    if not _EMAIL_RE.match(email):
        return jsonify({"error": "Enter a valid email address."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400
    if not full_name:
        return jsonify({"error": "Full name is required."}), 400

    if User.query.filter_by(email=email).first():
        return jsonify({"error": "An account with this email already exists."}), 409

    public_role = Role.query.filter_by(name="public").first()
    if not public_role:
        return jsonify({"error": "Server roles not initialized."}), 500

    user = User(
        email=email,
        full_name=full_name,
        role_id=public_role.id,
        district=district,
    )
    user.set_password(password)
    db.session.add(user)
    db.session.commit()

    token = create_access_token(
        identity=user.id,
        additional_claims={"role": public_role.name},
    )
    return jsonify({"access_token": token, "user": user.to_dict()}), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    """User login (ASHA workers and Public users). Rejects admin/supervisor accounts."""
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = User.query.filter_by(email=email).first()
    if not user or not user.check_password(password):
        return jsonify({"error": "Invalid email or password."}), 401

    role_name = user.role.name if user.role else "public"
    if role_name == "supervisor":
        return (
            jsonify(
                {
                    "error": "Supervisor/Admin accounts must sign in through Admin Login.",
                    "code": "USE_ADMIN_LOGIN",
                }
            ),
            403,
        )

    token = create_access_token(
        identity=user.id,
        additional_claims={"role": role_name},
    )
    return jsonify({"access_token": token, "user": user.to_dict()}), 200


@auth_bp.route("/admin/login", methods=["POST"])
def admin_login():
    """Separate Admin/Supervisor login endpoint."""
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = User.query.filter_by(email=email).first()
    if not user or not user.check_password(password):
        return jsonify({"error": "Invalid admin email or password."}), 401

    role_name = user.role.name if user.role else ""
    if role_name != "supervisor":
        return (
            jsonify(
                {
                    "error": "Admin access required. Please use User Login.",
                    "code": "ADMIN_REQUIRED",
                }
            ),
            403,
        )

    token = create_access_token(
        identity=user.id,
        additional_claims={"role": role_name},
    )
    return jsonify({"access_token": token, "user": user.to_dict()}), 200


@auth_bp.route("/me", methods=["GET"])
@jwt_required()
def me():
    """Return the currently signed-in user profile."""
    user = get_current_user()
    if not user:
        return jsonify({"error": "User not found"}), 401
    return jsonify({"user": user.to_dict()}), 200
