import hashlib
import io
import re
import smtplib
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from flask import Blueprint, Response, current_app, jsonify, request
from flask_jwt_extended import jwt_required
from PIL import Image

from app.auth import get_current_user, require_roles
from app.models import (
    Attachment,
    AttachmentBlob,
    Authority,
    DispatchLog,
    Household,
    Issue,
    IssueEvent,
    Patient,
    User,
    db,
    next_server_seq,
)

issues_bp = Blueprint("issues", __name__, url_prefix="/api")

MAX_JPEG_BYTES = 1_572_864  # 1.5 MB
MAX_DISPATCHES_PER_DAY = 10
ISSUE_COOLDOWN_SECONDS = 60
STALE_SENDING_SECONDS = 120

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_HEADER_UNSAFE_RE = re.compile(r"[\r\n\x00-\x1f\x7f]+")


def _strip_ctrl(text: str, max_len: int = 3000) -> str:
    return _CTRL_RE.sub("", text or "")[:max_len]


def _clean_header(text: str, max_len: int = 160) -> str:
    return _HEADER_UNSAFE_RE.sub(" ", text or "").strip()[:max_len]


def _send_dispatch_email(msg: EmailMessage) -> None:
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


def _serialize_dispatch(d: DispatchLog) -> dict:
    return {
        "id": d.id,
        "server_seq": d.server_seq,
        "issue_id": d.issue_id,
        "authority_id": d.authority_id,
        "op_id": d.op_id,
        "kind": d.kind,
        "state": d.state,
        "error_code": d.error_code,
        "message_id": d.message_id,
        "created_at": d.created_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        "updated_at": d.updated_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


@issues_bp.route("/authorities", methods=["GET"])
@jwt_required()
def list_authorities():
    """Return active global escalation authorities."""
    items = (
        Authority.query.filter_by(active=True)
        .order_by(Authority.level.asc(), Authority.name.asc())
        .all()
    )
    return jsonify({"authorities": [a.to_dict() for a in items]}), 200


@issues_bp.route("/attachments/<att_id>/content", methods=["PUT"])
@jwt_required()
def upload_attachment_content(att_id: str):
    """Upload raw image/jpeg bytes for an already-synced Attachment metadata row."""
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401

    att = db.session.get(Attachment, att_id)
    if not att:
        return jsonify({"error": "Attachment metadata must be synced first", "code": "metadata_first"}), 409
    if att.owner_id != user.id:
        return jsonify({"error": "Not found"}), 404

    content_type = (request.content_type or "").split(";", 1)[0].strip().lower()
    if content_type != "image/jpeg":
        return jsonify({"error": "Only image/jpeg is accepted", "code": "INVALID_MEDIA_TYPE"}), 415

    raw = request.get_data(cache=False) or b""
    if len(raw) == 0:
        return jsonify({"error": "Empty body", "code": "EMPTY_BODY"}), 400
    if len(raw) > MAX_JPEG_BYTES:
        return jsonify({"error": "Attachment exceeds 1.5 MB limit", "code": "PAYLOAD_TOO_LARGE"}), 413

    # Verify JPEG magic bytes + Pillow decode
    if not raw.startswith(b"\xff\xd8\xff"):
        return jsonify({"error": "Invalid JPEG magic bytes", "code": "INVALID_JPEG"}), 415
    try:
        img = Image.open(io.BytesIO(raw))
        if img.format != "JPEG":
            return jsonify({"error": "Not a valid JPEG image", "code": "INVALID_JPEG"}), 415
        img.verify()
    except Exception:
        return jsonify({"error": "Corrupt or invalid JPEG", "code": "INVALID_JPEG"}), 415

    expected_sha = (request.headers.get("X-Content-SHA256") or "").strip().lower()
    actual_sha = hashlib.sha256(raw).hexdigest().lower()
    if not expected_sha or expected_sha != actual_sha:
        return jsonify({"error": "SHA-256 mismatch", "code": "SHA256_MISMATCH"}), 422

    existing_blob = db.session.get(AttachmentBlob, att.id)
    if existing_blob:
        existing_sha = hashlib.sha256(existing_blob.data).hexdigest().lower()
        if existing_sha == actual_sha:
            return jsonify({"status": "ok", "id": att.id, "sha256": actual_sha}), 200
        return jsonify({"error": "Attachment content already exists with different hash", "code": "HASH_CONFLICT"}), 409

    blob = AttachmentBlob(id=att.id, owner_id=user.id, data=raw)
    db.session.add(blob)
    db.session.commit()
    return jsonify({"status": "ok", "id": att.id, "sha256": actual_sha}), 200


@issues_bp.route("/attachments/<att_id>/content", methods=["GET"])
@jwt_required()
def get_attachment_content(att_id: str):
    """Serve JPEG bytes only to the attachment owner."""
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401

    att = db.session.get(Attachment, att_id)
    if not att or att.deleted or att.owner_id != user.id:
        return jsonify({"error": "Not found"}), 404

    blob = db.session.get(AttachmentBlob, att.id)
    if not blob or blob.owner_id != user.id:
        return jsonify({"error": "Not found"}), 404

    resp = Response(blob.data, status=200, mimetype="image/jpeg")
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "private"
    return resp


@issues_bp.route("/issues/<issue_id>/dispatch", methods=["POST"])
@jwt_required()
def dispatch_issue(issue_id: str):
    """Idempotently dispatch an issue complaint email to an allowlisted authority."""
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401

    body = request.get_json(silent=True) or {}
    op_id = str(body.get("op_id") or "").strip()
    authority_id = str(body.get("authority_id") or "").strip()
    kind = str(body.get("kind") or "initial").strip()

    try:
        op_id = str(uuid.UUID(op_id))
        authority_id = str(uuid.UUID(authority_id))
    except ValueError:
        return jsonify({"error": "Invalid op_id or authority_id", "code": "INVALID_INPUT"}), 400

    if kind not in ("initial", "escalation", "reminder"):
        return jsonify({"error": "Invalid dispatch kind", "code": "INVALID_KIND"}), 400

    now = datetime.now(timezone.utc)

    # Check idempotency first
    existing = DispatchLog.query.filter_by(op_id=op_id).first()
    if existing:
        if existing.owner_id != user.id:
            return jsonify({"error": "Not found"}), 404
        updated_aware = (
            existing.updated_at
            if existing.updated_at.tzinfo
            else existing.updated_at.replace(tzinfo=timezone.utc)
        )
        if existing.state == "sending" and (now - updated_aware).total_seconds() > STALE_SENDING_SECONDS:
            existing.state = "failed"
            existing.error_code = "STALE_SENDING_TIMEOUT"
            existing.server_seq = next_server_seq()
            existing.updated_at = now
            db.session.commit()
        elif existing.state in ("sent", "sending"):
            return jsonify({"dispatch": _serialize_dispatch(existing)}), 200

    issue = db.session.get(Issue, issue_id)
    if not issue or issue.deleted or issue.owner_id != user.id:
        return jsonify({"error": "Issue not found", "code": "ISSUE_NOT_FOUND"}), 404

    if issue.status == "draft":
        return jsonify({"error": "Cannot dispatch a draft issue", "code": "ISSUE_IS_DRAFT"}), 422
    if not issue.consent_to_share:
        return jsonify({"error": "Patient or guardian consent is required", "code": "CONSENT_REQUIRED"}), 422

    authority = db.session.get(Authority, authority_id)
    if not authority or not authority.active:
        return jsonify({"error": "Selected authority is not active", "code": "INVALID_AUTHORITY"}), 422

    # Ensure all evidence attachments have uploaded blobs
    evidence_atts = Attachment.query.filter_by(
        issue_id=issue.id, owner_id=user.id, kind="evidence", deleted=False
    ).all()
    blobs = []
    for att in evidence_atts:
        blob = db.session.get(AttachmentBlob, att.id)
        if not blob:
            return jsonify({"error": "Evidence photos are not uploaded yet", "code": "BLOBS_NOT_UPLOADED"}), 409
        blobs.append((att, blob))

    # Daily user rate limit
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_count = DispatchLog.query.filter(
        DispatchLog.owner_id == user.id,
        DispatchLog.created_at >= day_start,
        DispatchLog.state == "sent",
    ).count()
    if today_count >= MAX_DISPATCHES_PER_DAY:
        return jsonify({"error": "Daily dispatch limit reached (10/day)", "code": "DAILY_DISPATCH_LIMIT"}), 429

    # Per-issue cooldown for non-escalations
    if kind != "escalation":
        recent = (
            DispatchLog.query.filter_by(issue_id=issue.id, owner_id=user.id, state="sent")
            .order_by(DispatchLog.created_at.desc())
            .first()
        )
        if recent:
            rec_time = (
                recent.created_at
                if recent.created_at.tzinfo
                else recent.created_at.replace(tzinfo=timezone.utc)
            )
            if (now - rec_time).total_seconds() < ISSUE_COOLDOWN_SECONDS:
                return jsonify({"error": "Please wait before sending again for this issue", "code": "ISSUE_COOLDOWN"}), 429

    # Commit 'sending' state BEFORE SMTP hand-off
    if existing and existing.state == "failed":
        dispatch = existing
        dispatch.state = "sending"
        dispatch.error_code = ""
        dispatch.authority_id = authority.id
        dispatch.kind = kind
        dispatch.server_seq = next_server_seq()
        dispatch.updated_at = now
    else:
        dispatch = DispatchLog(
            id=str(uuid.uuid4()),
            owner_id=user.id,
            server_seq=next_server_seq(),
            issue_id=issue.id,
            authority_id=authority.id,
            op_id=op_id,
            kind=kind,
            state="sending",
            created_at=now,
            updated_at=now,
        )
        db.session.add(dispatch)
    db.session.commit()

    # Compose plain-text email safely using EmailMessage (prevents header injection)
    kind_label = "ESCALATION" if kind == "escalation" else "REMINDER" if kind == "reminder" else "ISSUE REPORT"
    safe_ref = _clean_header(issue.reference_no, 32)
    safe_title = _clean_header(issue.title, 120)
    safe_cat = _clean_header(issue.category, 64)
    safe_worker_email = _clean_header(user.email, 254)
    safe_letter = _strip_ctrl(issue.letter_text, 3000)

    msg = EmailMessage()
    msg["Subject"] = f"[SAHAAYA {safe_ref}] {kind_label}: {safe_title}"
    msg["From"] = current_app.config["MAIL_FROM"]
    msg["To"] = authority.email
    msg["Reply-To"] = safe_worker_email
    msg_id = f"<{uuid.uuid4()}@sahaaya-demo.test>"
    msg["Message-ID"] = msg_id

    body_text = (
        "--- SAHAAYA ISSUE DISPATCH ---\n"
        "Prototype: demonstration data only\n"
        f"Reference: {safe_ref}\n"
        f"Category: {safe_cat}\n"
        f"Escalation Level: {issue.escalation_level}\n"
        f"Reporting Health Worker Contact: {safe_worker_email}\n"
        "----------------------------------------\n\n"
        f"{safe_letter}\n\n"
        "----------------------------------------\n"
        "This is a service/equipment issue report, not an emergency or medical message.\n"
    )
    msg.set_content(body_text)

    for idx, (_att, blob) in enumerate(blobs, start=1):
        msg.add_attachment(
            blob.data,
            maintype="image",
            subtype="jpeg",
            filename=f"{safe_ref}_photo_{idx}.jpg",
        )

    try:
        _send_dispatch_email(msg)
        dispatch.state = "sent"
        dispatch.message_id = msg_id
        dispatch.error_code = ""
        dispatch.server_seq = next_server_seq()
        dispatch.updated_at = datetime.now(timezone.utc)
        db.session.commit()
        current_app.logger.info(
            "dispatch_sent issue=%s authority_level=%s attachments=%d",
            issue.id[:8],
            authority.level,
            len(blobs),
        )
        return jsonify({"dispatch": _serialize_dispatch(dispatch)}), 200
    except Exception as err:
        dispatch.state = "failed"
        dispatch.error_code = f"SMTP_{type(err).__name__.upper()}"[:64]
        dispatch.server_seq = next_server_seq()
        dispatch.updated_at = datetime.now(timezone.utc)
        db.session.commit()
        current_app.logger.error(
            "dispatch_failed issue=%s err=%s",
            issue.id[:8],
            dispatch.error_code,
        )
        return (
            jsonify(
                {
                    "error": "Email dispatch failed; issue saved and can be retried.",
                    "code": dispatch.error_code,
                    "dispatch": _serialize_dispatch(dispatch),
                }
            ),
            502,
        )


@issues_bp.route("/admin/issues", methods=["GET"])
@require_roles("supervisor")
def admin_list_issues():
    """Admin endpoint: list all non-deleted complaints/issues across all users."""
    issues = (
        Issue.query.filter_by(deleted=False)
        .order_by(Issue.updated_at.desc())
        .all()
    )
    items = []
    for iss in issues:
        reporter = db.session.get(User, iss.owner_id)
        hh = db.session.get(Household, iss.household_id) if iss.household_id else None
        pt = db.session.get(Patient, iss.patient_id) if iss.patient_id else None
        auth = db.session.get(Authority, iss.authority_id) if iss.authority_id else None
        atts = Attachment.query.filter_by(issue_id=iss.id, deleted=False).all()
        events = (
            IssueEvent.query.filter_by(issue_id=iss.id, deleted=False)
            .order_by(IssueEvent.created_at.desc())
            .all()
        )
        items.append(
            {
                "id": iss.id,
                "reference_no": iss.reference_no,
                "title": iss.title,
                "description": iss.description,
                "category": iss.category,
                "device_type": iss.device_type,
                "problem": iss.problem,
                "priority": iss.priority,
                "status": iss.status,
                "escalation_level": iss.escalation_level,
                "authority_name": auth.name if auth else "",
                "reporter_name": reporter.full_name if reporter else "Unknown",
                "reporter_email": reporter.email if reporter else "",
                "household_code": hh.household_code if hh else "",
                "village": hh.village if hh else "",
                "patient_name": pt.full_name if pt else "",
                "resolution_note": iss.resolution_note,
                "created_at": iss.created_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "updated_at": iss.updated_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                "attachments": [
                    {"id": a.id, "kind": a.kind, "caption": a.caption} for a in atts
                ],
                "events": [
                    {
                        "id": e.id,
                        "type": e.type,
                        "from_status": e.from_status,
                        "to_status": e.to_status,
                        "note": e.note,
                        "created_at": e.created_at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                    }
                    for e in events
                ],
            }
        )
    return jsonify({"issues": items}), 200


@issues_bp.route("/admin/issues/<issue_id>/status", methods=["POST"])
@require_roles("supervisor")
def admin_update_issue_status(issue_id: str):
    """Admin endpoint: update complaint status and notify original owner on next sync."""
    iss = db.session.get(Issue, issue_id)
    if not iss or iss.deleted:
        return jsonify({"error": "Issue not found"}), 404

    body = request.get_json(silent=True) or {}
    new_status = str(body.get("status") or "").strip()
    note = _strip_ctrl(body.get("note") or "", 1000).strip()

    if new_status not in ("acknowledged", "in_progress", "resolved", "rejected"):
        return jsonify({"error": "Invalid status"}), 400

    now = datetime.now(timezone.utc)
    old_status = iss.status
    iss.status = new_status
    iss.updated_at = now
    iss.server_seq = next_server_seq()
    if new_status == "resolved":
        iss.resolved_at = now
        if note:
            iss.resolution_note = note

    ev = IssueEvent(
        id=str(uuid.uuid4()),
        owner_id=iss.owner_id,
        server_seq=next_server_seq(),
        issue_id=iss.id,
        type="resolved" if new_status == "resolved" else "authority_response",
        from_status=old_status,
        to_status=new_status,
        note=note or f"Admin updated status to {new_status}",
        created_at=now,
        updated_at=now,
    )
    db.session.add(ev)
    db.session.commit()
    return jsonify({"status": "ok", "issue_status": new_status}), 200


@issues_bp.route("/admin/attachments/<att_id>/content", methods=["GET"])
@require_roles("supervisor")
def admin_get_attachment_content(att_id: str):
    """Admin endpoint: view photo attached to any user's complaint."""
    att = db.session.get(Attachment, att_id)
    blob = db.session.get(AttachmentBlob, att_id) if att else None
    if not att or att.deleted or not blob:
        return jsonify({"error": "Not found"}), 404

    resp = Response(blob.data, status=200, mimetype="image/jpeg")
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Cache-Control"] = "private"
    return resp
