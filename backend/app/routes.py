import json
import re
import uuid
from datetime import date, datetime, timezone
from flask import Blueprint, current_app, g, jsonify, request
from psycopg.errors import ForeignKeyViolation, UniqueViolation

from app.auth import require_auth
from app.db import get_pool
from app.seed import seed_for_user

bp = Blueprint("main", __name__)

ENTITIES = (
    "households",
    "patients",
    "visits",
    "follow_ups",
    "referrals",
    "education_activities",
)
ENTITY_ORDER = {name: idx for idx, name in enumerate(ENTITIES)}

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_VALID_GENDERS = {"", "Female", "Male", "Other", "Prefer not to say"}
_VALID_FOLLOWUP_STATUS = {"pending", "completed"}
_VALID_REFERRAL_STATUS = {"pending", "completed", "cancelled"}
_VALID_OPS = {"create", "update", "delete"}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _parse_uuid(val, field: str) -> str:
    try:
        return str(uuid.UUID(str(val)))
    except Exception as exc:
        raise ValueError(f"INVALID_UUID:{field}") from exc


def _parse_date(val, field: str) -> date:
    s = str(val or "").strip()
    if not _DATE_RE.match(s):
        raise ValueError(f"INVALID_DATE:{field}")
    try:
        return date.fromisoformat(s)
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


def _clean_str(val, max_len: int = 500) -> str:
    if val is None:
        return ""
    return str(val).strip()[:max_len]


def _serialize_row(entity: str, row: dict) -> dict:
    out = {}
    for k, v in row.items():
        if k == "owner_id":
            continue
        if isinstance(v, uuid.UUID):
            out[k] = str(v)
        elif isinstance(v, datetime):
            out[k] = v.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        elif isinstance(v, date):
            out[k] = v.isoformat()
        else:
            out[k] = v
    if entity == "visits" and isinstance(out.get("education_topics"), str):
        try:
            out["education_topics"] = json.loads(out["education_topics"])
        except ValueError:
            out["education_topics"] = []
    return out


def _assert_owned(conn, table: str, record_id: str, owner_id: str, field: str):
    row = conn.execute(
        f"SELECT id FROM {table} WHERE id = %s AND owner_id = %s",
        (record_id, owner_id),
    ).fetchone()
    if not row:
        raise ValueError(f"FK_NOT_FOUND:{field}")


def _validate_and_upsert(conn, owner_id: str, entity: str, record_id: str, operation: str, payload: dict):
    """Validate payload fields and run LWW upsert. Returns (status, reason, server_record)."""
    created_at = _parse_ts(payload.get("created_at") or _now_utc(), "created_at")
    updated_at = _parse_ts(payload.get("updated_at") or _now_utc(), "updated_at")
    deleted = bool(payload.get("deleted", False)) or operation == "delete"

    if entity == "households":
        code = _clean_str(payload.get("household_code"), 32)
        head = _clean_str(payload.get("head_name"), 160)
        village = _clean_str(payload.get("village"), 160)
        contact = _clean_str(payload.get("contact"), 32)
        try:
            member_count = int(payload.get("member_count", 1))
        except (TypeError, ValueError) as exc:
            raise ValueError("INVALID_INT:member_count") from exc
        if not code or not head or not village:
            raise ValueError("MISSING_REQUIRED_FIELD")
        if member_count < 1 or member_count > 50:
            raise ValueError("OUT_OF_RANGE:member_count")

        row = conn.execute(
            """
            INSERT INTO households
            (id, owner_id, household_code, head_name, village, contact, member_count, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                household_code = EXCLUDED.household_code,
                head_name = EXCLUDED.head_name,
                village = EXCLUDED.village,
                contact = EXCLUDED.contact,
                member_count = EXCLUDED.member_count,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > households.updated_at
              AND households.owner_id = excluded.owner_id
            RETURNING *
            """,
            (record_id, owner_id, code, head, village, contact, member_count, created_at, updated_at, deleted),
        ).fetchone()

    elif entity == "patients":
        hh_id = _parse_uuid(payload.get("household_id"), "household_id")
        _assert_owned(conn, "households", hh_id, owner_id, "household_id")
        full_name = _clean_str(payload.get("full_name"), 160)
        if not full_name:
            raise ValueError("MISSING_REQUIRED_FIELD:full_name")
        try:
            age = int(payload.get("age"))
        except (TypeError, ValueError) as exc:
            raise ValueError("INVALID_INT:age") from exc
        if age < 0 or age > 120:
            raise ValueError("OUT_OF_RANGE:age")
        gender = _clean_str(payload.get("gender"), 32)
        if gender not in _VALID_GENDERS:
            raise ValueError("INVALID_ENUM:gender")
        contact = _clean_str(payload.get("contact"), 32)
        notes = _clean_str(payload.get("notes"), 1000)

        row = conn.execute(
            """
            INSERT INTO patients
            (id, owner_id, household_id, full_name, age, gender, contact, notes, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                household_id = EXCLUDED.household_id,
                full_name = EXCLUDED.full_name,
                age = EXCLUDED.age,
                gender = EXCLUDED.gender,
                contact = EXCLUDED.contact,
                notes = EXCLUDED.notes,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > patients.updated_at
              AND patients.owner_id = excluded.owner_id
            RETURNING *
            """,
            (record_id, owner_id, hh_id, full_name, age, gender, contact, notes, created_at, updated_at, deleted),
        ).fetchone()

    elif entity == "visits":
        hh_id = _parse_uuid(payload.get("household_id"), "household_id")
        _assert_owned(conn, "households", hh_id, owner_id, "household_id")
        pt_raw = payload.get("patient_id")
        pt_id = _parse_uuid(pt_raw, "patient_id") if pt_raw else None
        if pt_id:
            _assert_owned(conn, "patients", pt_id, owner_id, "patient_id")
        visit_date = _parse_date(payload.get("visit_date"), "visit_date")
        purpose = _clean_str(payload.get("purpose"), 160)
        if not purpose:
            raise ValueError("MISSING_REQUIRED_FIELD:purpose")
        observations = _clean_str(payload.get("observations"), 1000)
        topics = payload.get("education_topics") or []
        if not isinstance(topics, list):
            raise ValueError("INVALID_TYPE:education_topics")
        topics_clean = [_clean_str(t, 80) for t in topics[:20] if _clean_str(t, 80)]
        notes = _clean_str(payload.get("notes"), 1000)

        row = conn.execute(
            """
            INSERT INTO visits
            (id, owner_id, household_id, patient_id, visit_date, purpose, observations, education_topics, notes, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                household_id = EXCLUDED.household_id,
                patient_id = EXCLUDED.patient_id,
                visit_date = EXCLUDED.visit_date,
                purpose = EXCLUDED.purpose,
                observations = EXCLUDED.observations,
                education_topics = EXCLUDED.education_topics,
                notes = EXCLUDED.notes,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > visits.updated_at
              AND visits.owner_id = excluded.owner_id
            RETURNING *
            """,
            (
                record_id, owner_id, hh_id, pt_id, visit_date, purpose,
                observations, json.dumps(topics_clean), notes, created_at, updated_at, deleted,
            ),
        ).fetchone()

    elif entity == "follow_ups":
        pt_id = _parse_uuid(payload.get("patient_id"), "patient_id")
        _assert_owned(conn, "patients", pt_id, owner_id, "patient_id")
        visit_raw = payload.get("visit_id")
        visit_id = _parse_uuid(visit_raw, "visit_id") if visit_raw else None
        if visit_id:
            _assert_owned(conn, "visits", visit_id, owner_id, "visit_id")
        due_date = _parse_date(payload.get("due_date"), "due_date")
        reason = _clean_str(payload.get("reason"), 300)
        if not reason:
            raise ValueError("MISSING_REQUIRED_FIELD:reason")
        status = _clean_str(payload.get("status") or "pending", 20)
        if status not in _VALID_FOLLOWUP_STATUS:
            raise ValueError("INVALID_ENUM:status")
        completed_raw = payload.get("completed_at")
        completed_at = _parse_ts(completed_raw, "completed_at") if completed_raw else None

        row = conn.execute(
            """
            INSERT INTO follow_ups
            (id, owner_id, patient_id, visit_id, due_date, reason, status, completed_at, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                patient_id = EXCLUDED.patient_id,
                visit_id = EXCLUDED.visit_id,
                due_date = EXCLUDED.due_date,
                reason = EXCLUDED.reason,
                status = EXCLUDED.status,
                completed_at = EXCLUDED.completed_at,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > follow_ups.updated_at
              AND follow_ups.owner_id = excluded.owner_id
            RETURNING *
            """,
            (record_id, owner_id, pt_id, visit_id, due_date, reason, status, completed_at, created_at, updated_at, deleted),
        ).fetchone()

    elif entity == "referrals":
        pt_id = _parse_uuid(payload.get("patient_id"), "patient_id")
        _assert_owned(conn, "patients", pt_id, owner_id, "patient_id")
        visit_raw = payload.get("visit_id")
        visit_id = _parse_uuid(visit_raw, "visit_id") if visit_raw else None
        if visit_id:
            _assert_owned(conn, "visits", visit_id, owner_id, "visit_id")
        referred_to = _clean_str(payload.get("referred_to"), 200)
        reason = _clean_str(payload.get("reason"), 300)
        if not referred_to or not reason:
            raise ValueError("MISSING_REQUIRED_FIELD")
        referral_date = _parse_date(payload.get("referral_date"), "referral_date")
        status = _clean_str(payload.get("status") or "pending", 20)
        if status not in _VALID_REFERRAL_STATUS:
            raise ValueError("INVALID_ENUM:status")
        notes = _clean_str(payload.get("notes"), 1000)

        row = conn.execute(
            """
            INSERT INTO referrals
            (id, owner_id, patient_id, visit_id, referred_to, reason, referral_date, status, notes, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                patient_id = EXCLUDED.patient_id,
                visit_id = EXCLUDED.visit_id,
                referred_to = EXCLUDED.referred_to,
                reason = EXCLUDED.reason,
                referral_date = EXCLUDED.referral_date,
                status = EXCLUDED.status,
                notes = EXCLUDED.notes,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > referrals.updated_at
              AND referrals.owner_id = excluded.owner_id
            RETURNING *
            """,
            (record_id, owner_id, pt_id, visit_id, referred_to, reason, referral_date, status, notes, created_at, updated_at, deleted),
        ).fetchone()

    elif entity == "education_activities":
        hh_raw = payload.get("household_id")
        hh_id = _parse_uuid(hh_raw, "household_id") if hh_raw else None
        if hh_id:
            _assert_owned(conn, "households", hh_id, owner_id, "household_id")
        topic = _clean_str(payload.get("topic"), 200)
        if not topic:
            raise ValueError("MISSING_REQUIRED_FIELD:topic")
        activity_date = _parse_date(payload.get("activity_date"), "activity_date")
        try:
            participants_count = int(payload.get("participants_count", 1))
        except (TypeError, ValueError) as exc:
            raise ValueError("INVALID_INT:participants_count") from exc
        if participants_count < 1 or participants_count > 500:
            raise ValueError("OUT_OF_RANGE:participants_count")
        notes = _clean_str(payload.get("notes"), 1000)

        row = conn.execute(
            """
            INSERT INTO education_activities
            (id, owner_id, household_id, topic, activity_date, participants_count, notes, created_at, updated_at, deleted)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                household_id = EXCLUDED.household_id,
                topic = EXCLUDED.topic,
                activity_date = EXCLUDED.activity_date,
                participants_count = EXCLUDED.participants_count,
                notes = EXCLUDED.notes,
                updated_at = EXCLUDED.updated_at,
                deleted = EXCLUDED.deleted,
                server_seq = nextval('server_seq_counter')
            WHERE excluded.updated_at > education_activities.updated_at
              AND education_activities.owner_id = excluded.owner_id
            RETURNING *
            """,
            (record_id, owner_id, hh_id, topic, activity_date, participants_count, notes, created_at, updated_at, deleted),
        ).fetchone()
    else:
        raise ValueError("UNKNOWN_ENTITY")

    if row is not None:
        return "applied", "", _serialize_row(entity, row)

    # Conflict without update: either stale updated_at or owned by another user
    existing = conn.execute(
        f"SELECT * FROM {entity} WHERE id = %s",
        (record_id,),
    ).fetchone()
    if existing and str(existing["owner_id"]) != owner_id:
        return "rejected", "FORBIDDEN_RECORD", None
    if existing:
        return "rejected", "STALE_UPDATE", _serialize_row(entity, existing)
    return "rejected", "CONFLICT", None


@bp.route("/api/health", methods=["GET"])
def health():
    pool = get_pool()
    with pool.connection() as conn:
        conn.execute("SELECT 1").fetchone()
    return (
        jsonify(
            {
                "status": "ok",
                "phase": 2,
                "server_time": _now_utc().isoformat().replace("+00:00", "Z"),
            }
        ),
        200,
    )


@bp.route("/api/demo/seed", methods=["POST"])
@require_auth
def demo_seed():
    pool = get_pool()
    with pool.connection() as conn:
        counts = seed_for_user(conn, g.current_user["id"])
    return jsonify({"seeded": counts}), 200


@bp.route("/api/changes", methods=["GET"])
@require_auth
def get_changes():
    since_raw = request.args.get("since_seq", "0").strip()
    limit_raw = request.args.get("limit", "200").strip()
    try:
        since_seq = int(since_raw)
        limit = int(limit_raw)
    except ValueError:
        return jsonify({"error": "Invalid since_seq or limit parameter"}), 400

    if since_seq < 0 or limit < 1 or limit > 500:
        return jsonify({"error": "since_seq must be >= 0 and limit between 1 and 500"}), 400

    owner_id = g.current_user["id"]
    pool = get_pool()
    changes = {}
    counts = {}
    max_seq = since_seq
    has_more = False

    with pool.connection() as conn:
        for entity in ENTITIES:
            rows = conn.execute(
                f"""
                SELECT * FROM {entity}
                WHERE owner_id = %s AND server_seq > %s
                ORDER BY server_seq ASC
                LIMIT %s
                """,
                (owner_id, since_seq, limit + 1),
            ).fetchall()

            if len(rows) > limit:
                has_more = True
                rows = rows[:limit]

            serialized = []
            for r in rows:
                if r["server_seq"] > max_seq:
                    max_seq = r["server_seq"]
                serialized.append(_serialize_row(entity, r))

            changes[entity] = serialized
            counts[entity] = len(serialized)

    current_app.logger.info("api/changes user=%s counts=%s", owner_id[:8], counts)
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


@bp.route("/api/sync", methods=["POST"])
@require_auth
def sync_push():
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get("changes"), list):
        return jsonify({"error": "Expected JSON body with 'changes' array"}), 400

    raw_changes = body["changes"]
    if len(raw_changes) > 100:
        return jsonify({"error": "Batch size exceeds maximum of 100"}), 400

    # Process in parent-first order
    ordered = sorted(
        raw_changes,
        key=lambda c: ENTITY_ORDER.get(
            (c or {}).get("entity", ""), len(ENTITIES)
        ),
    )

    owner_id = g.current_user["id"]
    pool = get_pool()
    results = []

    with pool.connection() as conn:
        for item in ordered:
            if not isinstance(item, dict):
                results.append({"op_id": None, "status": "rejected", "reason": "INVALID_ITEM"})
                continue

            raw_op_id = item.get("op_id")
            entity = item.get("entity")
            raw_record_id = item.get("record_id")
            operation = item.get("operation")
            payload = item.get("payload")

            try:
                op_id = _parse_uuid(raw_op_id, "op_id")
                record_id = _parse_uuid(raw_record_id, "record_id")
            except ValueError as err:
                results.append(
                    {"op_id": raw_op_id, "status": "rejected", "reason": str(err)}
                )
                continue

            if entity not in ENTITY_ORDER or operation not in _VALID_OPS or not isinstance(payload, dict):
                results.append(
                    {"op_id": op_id, "status": "rejected", "reason": "INVALID_ENVELOPE"}
                )
                continue

            # Idempotency check
            seen = conn.execute(
                "SELECT status, reason FROM sync_log WHERE owner_id = %s AND op_id = %s",
                (owner_id, op_id),
            ).fetchone()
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
                with conn.transaction():
                    status, reason, server_record = _validate_and_upsert(
                        conn, owner_id, entity, record_id, operation, payload
                    )
                    conn.execute(
                        """
                        INSERT INTO sync_log (id, owner_id, op_id, entity, record_id, operation, status, reason)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (str(uuid.uuid4()), owner_id, op_id, entity, record_id, operation, status, reason),
                    )
                res_entry = {
                    "op_id": op_id,
                    "entity": entity,
                    "record_id": record_id,
                    "status": status,
                }
                if reason:
                    res_entry["reason"] = reason
                if server_record is not None:
                    res_entry["server_record"] = server_record
                results.append(res_entry)
            except (ValueError, ForeignKeyViolation, UniqueViolation) as err:
                reason_code = (
                    "UNIQUE_CONFLICT"
                    if isinstance(err, UniqueViolation)
                    else "FK_VIOLATION"
                    if isinstance(err, ForeignKeyViolation)
                    else str(err)
                )
                try:
                    with conn.transaction():
                        conn.execute(
                            """
                            INSERT INTO sync_log (id, owner_id, op_id, entity, record_id, operation, status, reason)
                            VALUES (%s, %s, %s, %s, %s, %s, 'rejected', %s)
                            ON CONFLICT (owner_id, op_id) DO NOTHING
                            """,
                            (str(uuid.uuid4()), owner_id, op_id, entity, record_id, operation, reason_code),
                        )
                except Exception:
                    pass
                results.append(
                    {
                        "op_id": op_id,
                        "entity": entity,
                        "record_id": record_id,
                        "status": "rejected",
                        "reason": reason_code,
                    }
                )

    return jsonify({"results": results}), 200
