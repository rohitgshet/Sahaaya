import uuid
from datetime import date, datetime, timezone
from flask import Blueprint, current_app, jsonify, request
from flask_jwt_extended import jwt_required
from sqlalchemy.exc import IntegrityError

from app.auth import get_current_user
from app.models import (
    Attachment,
    Authority,
    DispatchLog,
    EducationActivity,
    FollowUp,
    Household,
    Issue,
    IssueEvent,
    Patient,
    Referral,
    ReferralEvent,
    SyncLog,
    Visit,
    db,
    next_server_seq,
)
from app.seed import seed_user_demo_data

sync_bp = Blueprint("sync", __name__, url_prefix="/api")

SYNC_ENTITIES = (
    "households",
    "patients",
    "visits",
    "follow_ups",
    "referrals",
    "referral_events",
    "education_activities",
    "issues",
    "issue_events",
    "attachments",
)
ENTITY_ORDER = {name: idx for idx, name in enumerate(SYNC_ENTITIES)}

MODEL_MAP = {
    "households": Household,
    "patients": Patient,
    "visits": Visit,
    "follow_ups": FollowUp,
    "referrals": Referral,
    "referral_events": ReferralEvent,
    "education_activities": EducationActivity,
    "issues": Issue,
    "issue_events": IssueEvent,
    "attachments": Attachment,
}

# Allowed issue status transitions
VALID_ISSUE_TRANSITIONS = {
    "draft": {"submitted"},
    "submitted": {"acknowledged", "in_progress", "resolved", "rejected", "withdrawn"},
    "acknowledged": {"in_progress", "resolved", "rejected", "withdrawn"},
    "in_progress": {"resolved", "rejected", "withdrawn"},
    "rejected": {"submitted"},
    "resolved": {"in_progress"},  # reopen (requires note)
    "withdrawn": set(),
}

VALID_ISSUE_CATEGORIES = {
    "assistive_device_damaged_or_lost",
    "assistive_device_not_delivered",
    "supply_or_service_problem",
    "facility_or_access_problem",
    "entitlement_or_document_problem",
    "other",
}
VALID_DEVICE_TYPES = {
    "hearing_aid",
    "wheelchair",
    "spectacles",
    "walking_aid",
    "other_device",
}
VALID_ISSUE_EVENT_TYPES = {
    "created",
    "submitted",
    "escalated",
    "status_changed",
    "authority_response",
    "note",
    "photo_added",
    "resolved",
    "reopened",
}
VALID_REFERRAL_STATUSES = {"Pending", "Accepted", "Completed", "Cancelled"}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _parse_uuid(val, field: str) -> str:
    try:
        return str(uuid.UUID(str(val)))
    except Exception as exc:
        raise ValueError(f"INVALID_UUID:{field}") from exc


def _parse_date(val, field: str) -> date:
    try:
        return date.fromisoformat(str(val or "").strip())
    except ValueError as exc:
        raise ValueError(f"INVALID_DATE:{field}") from exc


def _parse_ts(val, field: str) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    s = str(val or "").strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise ValueError(f"INVALID_TIMESTAMP:{field}") from exc


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _clean_str(val, max_len: int = 500) -> str:
    if val is None:
        return ""
    return str(val).strip()[:max_len]


def _serialize_model(obj) -> dict:
    out = {}
    for col in obj.__table__.columns:
        if col.name == "owner_id":
            continue
        v = getattr(obj, col.name)
        if isinstance(v, datetime):
            out[col.name] = _aware(v).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        elif isinstance(v, date):
            out[col.name] = v.isoformat()
        else:
            out[col.name] = v
    return out


def _assert_owned(model_cls, rec_id: str, owner_id: str, field: str):
    row = db.session.get(model_cls, rec_id)
    if not row or row.owner_id != owner_id:
        raise ValueError(f"FK_NOT_FOUND:{field}")
    return row


def _upsert_record(owner_id: str, entity: str, record_id: str, operation: str, payload: dict):
    model_cls = MODEL_MAP[entity]
    existing = db.session.get(model_cls, record_id)
    if existing and existing.owner_id != owner_id:
        return "rejected", "FORBIDDEN_RECORD", None

    created_at = _parse_ts(payload.get("created_at") or _now_utc(), "created_at")
    updated_at = _parse_ts(payload.get("updated_at") or _now_utc(), "updated_at")
    deleted = bool(payload.get("deleted", False)) or operation == "delete"

    if existing and updated_at <= _aware(existing.updated_at):
        return "rejected", "STALE_UPDATE", _serialize_model(existing)

    obj = existing or model_cls(id=record_id, owner_id=owner_id, created_at=created_at)

    if entity == "households":
        code = _clean_str(payload.get("household_code"), 32)
        head = _clean_str(payload.get("head_name"), 160)
        village = _clean_str(payload.get("village"), 160)
        if not code or not head:
            raise ValueError("MISSING_REQUIRED_FIELD")
        mc = int(payload.get("member_count", 1))
        if mc < 1 or mc > 50:
            raise ValueError("OUT_OF_RANGE:member_count")
        obj.household_code = code
        obj.head_name = head
        obj.village = village
        obj.contact = _clean_str(payload.get("contact"), 32)
        obj.member_count = mc

    elif entity == "patients":
        hh_id = _parse_uuid(payload.get("household_id"), "household_id")
        _assert_owned(Household, hh_id, owner_id, "household_id")
        name = _clean_str(payload.get("full_name"), 160)
        if not name:
            raise ValueError("MISSING_REQUIRED_FIELD:full_name")
        age = int(payload.get("age"))
        if age < 0 or age > 120:
            raise ValueError("OUT_OF_RANGE:age")
        gender = _clean_str(payload.get("gender"), 32)
        if gender not in ("", "Female", "Male", "Other", "Prefer not to say"):
            raise ValueError("INVALID_ENUM:gender")
        obj.household_id = hh_id
        obj.full_name = name
        obj.age = age
        obj.gender = gender
        obj.contact = _clean_str(payload.get("contact"), 32)
        obj.notes = _clean_str(payload.get("notes"), 1000)

    elif entity == "visits":
        hh_id = _parse_uuid(payload.get("household_id"), "household_id")
        _assert_owned(Household, hh_id, owner_id, "household_id")
        pt_id = _parse_uuid(payload["patient_id"], "patient_id") if payload.get("patient_id") else None
        if pt_id:
            _assert_owned(Patient, pt_id, owner_id, "patient_id")
        purpose = _clean_str(payload.get("purpose"), 160)
        if not purpose:
            raise ValueError("MISSING_REQUIRED_FIELD:purpose")
        topics = payload.get("education_topics") or []
        if not isinstance(topics, list):
            raise ValueError("INVALID_TYPE:education_topics")
        obj.household_id = hh_id
        obj.patient_id = pt_id
        obj.visit_date = _parse_date(payload.get("visit_date"), "visit_date")
        obj.purpose = purpose
        obj.observations = _clean_str(payload.get("observations"), 1000)
        obj.education_topics = [_clean_str(t, 80) for t in topics[:20] if _clean_str(t, 80)]
        obj.notes = _clean_str(payload.get("notes"), 1000)

    elif entity == "follow_ups":
        pt_id = _parse_uuid(payload.get("patient_id"), "patient_id")
        _assert_owned(Patient, pt_id, owner_id, "patient_id")
        vs_id = _parse_uuid(payload["visit_id"], "visit_id") if payload.get("visit_id") else None
        if vs_id:
            _assert_owned(Visit, vs_id, owner_id, "visit_id")
        reason = _clean_str(payload.get("reason"), 300)
        if not reason:
            raise ValueError("MISSING_REQUIRED_FIELD:reason")
        st = _clean_str(payload.get("status") or "pending", 20)
        if st not in ("pending", "completed"):
            raise ValueError("INVALID_ENUM:status")
        comp = _parse_ts(payload["completed_at"], "completed_at") if payload.get("completed_at") else None
        obj.patient_id = pt_id
        obj.visit_id = vs_id
        obj.due_date = _parse_date(payload.get("due_date"), "due_date")
        obj.reason = reason
        obj.status = st
        obj.completed_at = comp

    elif entity == "referrals":
        pt_id = _parse_uuid(payload.get("patient_id"), "patient_id")
        _assert_owned(Patient, pt_id, owner_id, "patient_id")
        vs_id = _parse_uuid(payload["visit_id"], "visit_id") if payload.get("visit_id") else None
        if vs_id:
            _assert_owned(Visit, vs_id, owner_id, "visit_id")
        fac = _clean_str(payload.get("referred_to"), 200)
        reason = _clean_str(payload.get("reason"), 300)
        if not fac or not reason:
            raise ValueError("MISSING_REQUIRED_FIELD")
        st = _clean_str(payload.get("status") or "Pending", 20)
        if st not in VALID_REFERRAL_STATUSES:
            raise ValueError("INVALID_ENUM:status")
        obj.patient_id = pt_id
        obj.visit_id = vs_id
        obj.referred_to = fac
        obj.reason = reason
        obj.referral_date = _parse_date(payload.get("referral_date"), "referral_date")
        obj.status = st
        obj.notes = _clean_str(payload.get("notes"), 1000)

    elif entity == "referral_events":
        ref_id = _parse_uuid(payload.get("referral_id"), "referral_id")
        _assert_owned(Referral, ref_id, owner_id, "referral_id")
        to_st = _clean_str(payload.get("to_status"), 20)
        if to_st not in VALID_REFERRAL_STATUSES:
            raise ValueError("INVALID_ENUM:to_status")
        from_st = _clean_str(payload.get("from_status"), 20) or None
        obj.referral_id = ref_id
        obj.from_status = from_st
        obj.to_status = to_st
        obj.note = _clean_str(payload.get("note"), 500)

    elif entity == "education_activities":
        hh_id = _parse_uuid(payload["household_id"], "household_id") if payload.get("household_id") else None
        if hh_id:
            _assert_owned(Household, hh_id, owner_id, "household_id")
        vs_id = _parse_uuid(payload["visit_id"], "visit_id") if payload.get("visit_id") else None
        if vs_id:
            _assert_owned(Visit, vs_id, owner_id, "visit_id")
        topic = _clean_str(payload.get("topic"), 120)
        if not topic:
            raise ValueError("MISSING_REQUIRED_FIELD:topic")
        pc = int(payload.get("participants_count", 1))
        if pc < 1 or pc > 500:
            raise ValueError("OUT_OF_RANGE:participants_count")
        obj.household_id = hh_id
        obj.visit_id = vs_id
        obj.topic = topic
        obj.activity_date = _parse_date(payload.get("activity_date"), "activity_date")
        obj.participants_count = pc
        obj.notes = _clean_str(payload.get("notes"), 1000)

    elif entity == "issues":
        pt_id = _parse_uuid(payload["patient_id"], "patient_id") if payload.get("patient_id") else None
        hh_id = _parse_uuid(payload["household_id"], "household_id") if payload.get("household_id") else None
        if not pt_id and not hh_id:
            raise ValueError("MISSING_PATIENT_OR_HOUSEHOLD")
        if pt_id:
            _assert_owned(Patient, pt_id, owner_id, "patient_id")
        if hh_id:
            _assert_owned(Household, hh_id, owner_id, "household_id")

        cat = _clean_str(payload.get("category"), 64)
        if cat not in VALID_ISSUE_CATEGORIES:
            raise ValueError("INVALID_ENUM:category")
        dev = _clean_str(payload.get("device_type"), 40) or None
        if dev and dev not in VALID_DEVICE_TYPES:
            raise ValueError("INVALID_ENUM:device_type")
        ref_no = _clean_str(payload.get("reference_no"), 32)
        title = _clean_str(payload.get("title"), 200)
        if not ref_no or not title:
            raise ValueError("MISSING_REQUIRED_FIELD")
        priority = _clean_str(payload.get("priority") or "normal", 16)
        if priority not in ("normal", "high"):
            raise ValueError("INVALID_ENUM:priority")
        new_status = _clean_str(payload.get("status") or "draft", 24)
        if new_status not in VALID_ISSUE_TRANSITIONS:
            raise ValueError("INVALID_ENUM:status")

        # Server-side status transition validation
        if existing and new_status != existing.status:
            allowed = VALID_ISSUE_TRANSITIONS.get(existing.status, set())
            if new_status not in allowed:
                return "rejected", f"INVALID_STATUS_TRANSITION:{existing.status}->{new_status}", _serialize_model(existing)
            if existing.status == "resolved" and new_status == "in_progress":
                reopen_note = _clean_str(payload.get("reopen_note") or payload.get("resolution_note"), 1000)
                if not reopen_note:
                    return "rejected", "REOPEN_NOTE_REQUIRED", _serialize_model(existing)

        level = int(payload.get("escalation_level", 1))
        if level < 1 or level > 4:
            raise ValueError("OUT_OF_RANGE:escalation_level")
        auth_id = _parse_uuid(payload["authority_id"], "authority_id") if payload.get("authority_id") else None
        if auth_id and not db.session.get(Authority, auth_id):
            raise ValueError("FK_NOT_FOUND:authority_id")

        consent_by = _clean_str(payload.get("consent_by"), 20) or None
        if consent_by and consent_by not in ("patient", "guardian"):
            raise ValueError("INVALID_ENUM:consent_by")

        obj.reference_no = ref_no
        obj.patient_id = pt_id
        obj.household_id = hh_id
        obj.category = cat
        obj.device_type = dev
        obj.problem = _clean_str(payload.get("problem"), 120)
        obj.title = title
        obj.description = _clean_str(payload.get("description"), 2000)
        obj.priority = priority
        obj.status = new_status
        obj.escalation_level = level
        obj.authority_id = auth_id
        obj.letter_text = _clean_str(payload.get("letter_text"), 3000)
        obj.consent_to_share = bool(payload.get("consent_to_share", False))
        obj.consent_by = consent_by
        obj.consent_at = _parse_ts(payload["consent_at"], "consent_at") if payload.get("consent_at") else None
        obj.review_date = _parse_date(payload["review_date"], "review_date") if payload.get("review_date") else None
        obj.submitted_at = _parse_ts(payload["submitted_at"], "submitted_at") if payload.get("submitted_at") else None
        obj.resolved_at = _parse_ts(payload["resolved_at"], "resolved_at") if payload.get("resolved_at") else None
        obj.resolution_note = _clean_str(payload.get("resolution_note"), 2000)
        obj.patient_confirmed_resolved = bool(payload.get("patient_confirmed_resolved", False))

    elif entity == "issue_events":
        iss_id = _parse_uuid(payload.get("issue_id"), "issue_id")
        _assert_owned(Issue, iss_id, owner_id, "issue_id")
        ev_type = _clean_str(payload.get("type"), 32)
        if ev_type not in VALID_ISSUE_EVENT_TYPES:
            raise ValueError("INVALID_ENUM:type")
        obj.issue_id = iss_id
        obj.type = ev_type
        obj.from_status = _clean_str(payload.get("from_status"), 24) or None
        obj.to_status = _clean_str(payload.get("to_status"), 24) or None
        obj.note = _clean_str(payload.get("note"), 1000)

    elif entity == "attachments":
        iss_id = _parse_uuid(payload.get("issue_id"), "issue_id")
        _assert_owned(Issue, iss_id, owner_id, "issue_id")
        kind = _clean_str(payload.get("kind"), 20)
        if kind not in ("evidence", "resolution"):
            raise ValueError("INVALID_ENUM:kind")
        if not existing and not deleted:
            existing_count = Attachment.query.filter_by(
                issue_id=iss_id, owner_id=owner_id, kind=kind, deleted=False
            ).count()
            limit = 3 if kind == "evidence" else 2
            if existing_count >= limit:
                return "rejected", f"MAX_ATTACHMENTS_{kind.upper()}", None
        mime = _clean_str(payload.get("mime") or "image/jpeg", 32)
        if mime != "image/jpeg":
            raise ValueError("INVALID_ENUM:mime")
        size_bytes = int(payload.get("size_bytes", 0))
        if size_bytes <= 0 or size_bytes > 1_572_864:
            raise ValueError("OUT_OF_RANGE:size_bytes")
        sha256 = _clean_str(payload.get("sha256"), 64).lower()
        if len(sha256) != 64:
            raise ValueError("INVALID_SHA256")
        obj.issue_id = iss_id
        obj.kind = kind
        obj.mime = mime
        obj.size_bytes = size_bytes
        obj.sha256 = sha256
        obj.width = int(payload.get("width", 1))
        obj.height = int(payload.get("height", 1))
        obj.caption = _clean_str(payload.get("caption"), 200)

    obj.updated_at = updated_at
    obj.deleted = deleted
    obj.server_seq = next_server_seq()

    if not existing:
        db.session.add(obj)
    db.session.flush()
    return "applied", "", _serialize_model(obj)


@sync_bp.route("/demo/seed", methods=["POST"])
@jwt_required()
def demo_seed():
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401
    res = seed_user_demo_data(user.id)
    return jsonify(res), 200


@sync_bp.route("/changes", methods=["GET"])
@jwt_required()
def get_changes():
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401

    try:
        since_seq = int(request.args.get("since_seq", "0"))
        limit = int(request.args.get("limit", "200"))
    except ValueError:
        return jsonify({"error": "Invalid since_seq or limit"}), 400
    if since_seq < 0 or limit < 1 or limit > 500:
        return jsonify({"error": "since_seq >= 0 and limit 1..500 required"}), 400

    changes = {}
    max_seq = since_seq
    has_more = False

    pull_map = {**MODEL_MAP, "dispatches": DispatchLog}
    for entity, model_cls in pull_map.items():
        rows = (
            model_cls.query.filter(
                model_cls.owner_id == user.id,
                model_cls.server_seq > since_seq,
            )
            .order_by(model_cls.server_seq.asc())
            .limit(limit + 1)
            .all()
        )
        if len(rows) > limit:
            has_more = True
            rows = rows[:limit]
        items = []
        for r in rows:
            if r.server_seq > max_seq:
                max_seq = r.server_seq
            items.append(_serialize_model(r))
        changes[entity] = items

    return (
        jsonify(
            {
                "since_seq": since_seq,
                "max_seq": max_seq,
                "has_more": has_more,
                "server_time": _now_utc().isoformat().replace("+00:00", "Z"),
                "changes": changes,
            }
        ),
        200,
    )


@sync_bp.route("/sync", methods=["POST"])
@jwt_required()
def sync_push():
    user = get_current_user()
    if not user:
        return jsonify({"error": "Authentication required"}), 401

    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("changes"), list):
        return jsonify({"error": "Expected JSON body with 'changes' array"}), 400

    raw_changes = body["changes"]
    if len(raw_changes) > 100:
        return jsonify({"error": "Batch size exceeds maximum of 100"}), 400

    ordered = sorted(
        raw_changes,
        key=lambda c: ENTITY_ORDER.get((c or {}).get("entity", ""), len(SYNC_ENTITIES)),
    )

    results = []
    for item in ordered:
        if not isinstance(item, dict):
            results.append({"op_id": None, "status": "rejected", "reason": "INVALID_ITEM"})
            continue

        raw_op = item.get("op_id")
        entity = item.get("entity")
        raw_rec = item.get("record_id")
        operation = item.get("operation")
        payload = item.get("payload")

        try:
            op_id = _parse_uuid(raw_op, "op_id")
            record_id = _parse_uuid(raw_rec, "record_id")
        except ValueError as err:
            results.append({"op_id": raw_op, "status": "rejected", "reason": str(err)})
            continue

        if entity not in ENTITY_ORDER or operation not in ("create", "update", "delete") or not isinstance(payload, dict):
            results.append({"op_id": op_id, "status": "rejected", "reason": "INVALID_ENVELOPE"})
            continue

        seen = SyncLog.query.filter_by(user_id=user.id, op_id=op_id).first()
        if seen:
            results.append(
                {
                    "op_id": op_id,
                    "entity": entity,
                    "record_id": record_id,
                    "status": "skipped",
                    "reason": "DUPLICATE_OP",
                }
            )
            continue

        try:
            with db.session.begin_nested():
                status, reason, srv_rec = _upsert_record(
                    user.id, entity, record_id, operation, payload
                )
                db.session.add(
                    SyncLog(
                        user_id=user.id,
                        op_id=op_id,
                        entity=entity,
                        record_id=record_id,
                        status=status,
                        reason=reason,
                    )
                )
            db.session.commit()
            entry = {
                "op_id": op_id,
                "entity": entity,
                "record_id": record_id,
                "status": status,
            }
            if reason:
                entry["reason"] = reason
            if srv_rec is not None:
                entry["server_record"] = srv_rec
            results.append(entry)
        except (ValueError, IntegrityError) as err:
            db.session.rollback()
            reason_code = "INTEGRITY_ERROR" if isinstance(err, IntegrityError) else str(err)
            try:
                db.session.add(
                    SyncLog(
                        user_id=user.id,
                        op_id=op_id,
                        entity=entity,
                        record_id=record_id,
                        status="rejected",
                        reason=reason_code[:120],
                    )
                )
                db.session.commit()
            except Exception:
                db.session.rollback()
            results.append(
                {
                    "op_id": op_id,
                    "entity": entity,
                    "record_id": record_id,
                    "status": "rejected",
                    "reason": reason_code,
                }
            )

    current_app.logger.info("sync_push user=%s count=%d", user.id[:8], len(results))
    return jsonify({"results": results}), 200
