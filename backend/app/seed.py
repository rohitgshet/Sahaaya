import hashlib
import io
import json
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from PIL import Image, ImageDraw

from app.models import (
    Area,
    AshaAssignment,
    Attachment,
    AttachmentBlob,
    Authority,
    EducationActivity,
    FollowUp,
    Household,
    Issue,
    IssueEvent,
    Patient,
    Referral,
    ReferralEvent,
    Role,
    User,
    Visit,
    db,
    next_server_seq,
)


def _seed_uuid(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"sahaaya.seed.{key}"))


def _user_seed_uuid(owner_id: str, key: str) -> str:
    return str(uuid.uuid5(uuid.UUID(str(owner_id)), f"sahaaya.demo.{key}"))


def _make_placeholder_jpeg(label: str, color: tuple[int, int, int]) -> tuple[bytes, int, int, str]:
    """Generate a tiny fictional placeholder JPEG (no real photos of people)."""
    img = Image.new("RGB", (320, 200), color=color)
    draw = ImageDraw.Draw(img)
    draw.rectangle([24, 24, 296, 176], outline=(255, 255, 255), width=4)
    draw.text((40, 88), label, fill=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=75)
    raw = buf.getvalue()
    sha = hashlib.sha256(raw).hexdigest()
    return raw, 320, 200, sha


def load_authorities(json_path: str) -> int:
    """Load fictional authorities from backend/config/authorities.json at startup."""
    path = Path(json_path)
    if not path.exists():
        return 0
    items = json.loads(path.read_text(encoding="utf-8"))
    for item in items:
        auth = db.session.get(Authority, item["id"])
        if not auth:
            auth = Authority(id=item["id"])
            db.session.add(auth)
        auth.name = item["name"]
        auth.level = int(item["level"])
        auth.email = item["email"]
        auth.active = bool(item.get("active", True))
        auth.notes = item.get("notes", "")
    db.session.commit()
    return len(items)


def seed_data() -> dict:
    """Idempotently seed roles, areas, 1 supervisor, 2 ASHA workers, and 1 public user."""
    for role_name in ("public", "asha", "supervisor"):
        if not Role.query.filter_by(name=role_name).first():
            db.session.add(Role(name=role_name))
    db.session.commit()

    roles = {r.name: r for r in Role.query.all()}

    areas_spec = [
        ("area-1", "Nandipur PHC", "health_centre", "Sahyadri"),
        ("area-2", "Kesarwadi", "village", "Sahyadri"),
        ("area-3", "Chandanpur", "village", "Sahyadri"),
        ("area-4", "Rampur", "village", "Sahyadri"),
    ]
    for key, name, area_type, district in areas_spec:
        area_id = _seed_uuid(key)
        if not db.session.get(Area, area_id):
            db.session.add(
                Area(id=area_id, name=name, area_type=area_type, district=district)
            )
    db.session.commit()

    users_spec = [
        ("sup-1", "supervisor@sahaaya.org", "Dr. Meera Kulkarni", "supervisor", "Sahyadri"),
        ("asha-1", "asha1@sahaaya.org", "Sunita Patil", "asha", "Sahyadri"),
        ("asha-2", "asha2@sahaaya.org", "Kavita Joshi", "asha", "Sahyadri"),
        ("pub-1", "public@sahaaya.org", "Ravi Deshmukh", "public", "Sahyadri"),
    ]
    for key, email, full_name, role_name, district in users_spec:
        if not User.query.filter_by(email=email).first():
            u = User(
                id=_seed_uuid(key),
                email=email,
                full_name=full_name,
                role_id=roles[role_name].id,
                district=district,
            )
            u.set_password("password123")
            db.session.add(u)
    db.session.commit()

    assignments_spec = [
        ("assign-1", "area-1", "asha-1", "sup-1"),
        ("assign-2", "area-2", "asha-1", "sup-1"),
        ("assign-3", "area-3", "asha-2", "sup-1"),
    ]
    for key, area_key, asha_key, sup_key in assignments_spec:
        area_id = _seed_uuid(area_key)
        if not AshaAssignment.query.filter_by(area_id=area_id).first():
            db.session.add(
                AshaAssignment(
                    id=_seed_uuid(key),
                    area_id=area_id,
                    asha_user_id=_seed_uuid(asha_key),
                    assigned_by_id=_seed_uuid(sup_key),
                )
            )
    db.session.commit()

    return {
        "roles": Role.query.count(),
        "areas": Area.query.count(),
        "users": User.query.count(),
        "assignments": AshaAssignment.query.count(),
    }


def seed_user_demo_data(owner_id: str) -> dict:
    """Idempotently seed fictional households, patients, visits, follow-ups, referrals, education, and 2 issues for one user."""
    today = date.today()
    now = datetime.now(timezone.utc)

    def d(offset: int) -> date:
        return today + timedelta(days=offset)

    def u(key: str) -> str:
        return _user_seed_uuid(owner_id, key)

    households_spec = [
        ("hh-1", "HH-0001", "Lakshmi Devi", "Nandipur", "9800011001", 4),
        ("hh-2", "HH-0002", "Ramesh Verma", "Nandipur", "9800011002", 5),
        ("hh-3", "HH-0003", "Savitri Bai", "Kesarwadi", "", 3),
        ("hh-4", "HH-0004", "Mahesh Patel", "Kesarwadi", "9800011004", 6),
        ("hh-5", "HH-0005", "Anita Kumari", "Chandanpur", "9800011005", 2),
        ("hh-6", "HH-0006", "Gopal Das", "Chandanpur", "9800011006", 4),
    ]
    for key, code, head, village, contact, members in households_spec:
        hid = u(key)
        if not db.session.get(Household, hid):
            db.session.add(
                Household(
                    id=hid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    household_code=code,
                    head_name=head,
                    village=village,
                    contact=contact,
                    member_count=members,
                    created_at=now,
                    updated_at=now,
                )
            )

    patients_spec = [
        ("pt-1", "hh-1", "Lakshmi Devi", 34, "Female", "9800011001", "Maternal wellness check"),
        ("pt-2", "hh-1", "Aarav Devi", 4, "Male", "", "Growth monitoring"),
        ("pt-3", "hh-2", "Ramesh Verma", 58, "Male", "9800011002", "BP awareness follow-up"),
        ("pt-4", "hh-2", "Sunita Verma", 52, "Female", "9800011002", "Nutrition counseling"),
        ("pt-5", "hh-3", "Savitri Bai", 67, "Female", "", "Mobility and hearing support"),
        ("pt-6", "hh-3", "Kiran Bai", 26, "Female", "", "Postnatal support"),
        ("pt-7", "hh-4", "Mahesh Patel", 41, "Male", "9800011004", "General check-in"),
        ("pt-8", "hh-4", "Meena Patel", 38, "Female", "9800011004", "Iron-rich diet guidance"),
        ("pt-9", "hh-4", "Riya Patel", 1, "Female", "", "Immunization reminder"),
        ("pt-10", "hh-5", "Anita Kumari", 29, "Female", "9800011005", "Prenatal wellness check"),
        ("pt-11", "hh-6", "Gopal Das", 63, "Male", "9800011006", "Foot care & walking aid"),
        ("pt-12", "hh-6", "Pooja Das", 19, "Female", "", "Adolescent nutrition"),
    ]
    for key, hh_key, name, age, gender, contact, notes in patients_spec:
        pid = u(key)
        if not db.session.get(Patient, pid):
            db.session.add(
                Patient(
                    id=pid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    household_id=u(hh_key),
                    full_name=name,
                    age=age,
                    gender=gender,
                    contact=contact,
                    notes=notes,
                    created_at=now,
                    updated_at=now,
                )
            )

    visits_spec = [
        ("vs-1", "hh-1", "pt-1", -10, "Routine check", "Energy levels good", ["hygiene", "nutrition"]),
        ("vs-2", "hh-1", "pt-2", -7, "Child growth check", "Active and playful", ["hygiene"]),
        ("vs-3", "hh-2", "pt-3", -6, "Follow-up", "Asked about salt reduction", ["nutrition"]),
        ("vs-4", "hh-2", None, -5, "Household awareness", "Water storage covered", ["hygiene", "preventive care"]),
        ("vs-5", "hh-3", "pt-5", -4, "Routine check", "Checked hearing aid battery", ["preventive care"]),
        ("vs-6", "hh-3", "pt-6", -3, "Maternal / child check", "Resting well", ["maternal health"]),
        ("vs-7", "hh-4", "pt-8", -3, "Nutrition check", "Using leafy greens", ["nutrition"]),
        ("vs-8", "hh-4", "pt-9", -2, "Follow-up", "Card reviewed", ["preventive care"]),
        ("vs-9", "hh-5", "pt-10", -2, "Maternal / child check", "Comfortable", ["maternal health"]),
        ("vs-10", "hh-6", "pt-11", -1, "Routine check", "Checked walking aid", ["preventive care"]),
        ("vs-11", "hh-6", "pt-12", -1, "Nutrition check", "Meal timing discussed", ["nutrition"]),
        ("vs-12", "hh-1", "pt-1", 0, "Follow-up", "Morning check done", ["hygiene"]),
        ("vs-13", "hh-2", "pt-4", 0, "Nutrition check", "Meal prep discussed", ["nutrition"]),
        ("vs-14", "hh-4", None, -8, "Household awareness", "Seasonal hygiene", ["hygiene"]),
        ("vs-15", "hh-5", "pt-10", -12, "Routine check", "Baseline intake", ["maternal health"]),
    ]
    for key, hh_key, pt_key, offset, purpose, obs, topics in visits_spec:
        vid = u(key)
        if not db.session.get(Visit, vid):
            db.session.add(
                Visit(
                    id=vid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    household_id=u(hh_key),
                    patient_id=u(pt_key) if pt_key else None,
                    visit_date=d(offset),
                    purpose=purpose,
                    observations=obs,
                    education_topics=topics,
                    created_at=now,
                    updated_at=now,
                )
            )

    followups_spec = [
        ("fu-1", "pt-5", "vs-5", -4, "Check hearing aid replacement", "pending", None),
        ("fu-2", "pt-3", "vs-3", -2, "Review low-salt meal plan", "pending", None),
        ("fu-3", "pt-9", "vs-8", -1, "Confirm immunization clinic visit", "pending", None),
        ("fu-4", "pt-10", "vs-9", 0, "Prenatal wellness check-in", "pending", None),
        ("fu-5", "pt-11", "vs-10", 0, "Follow up on walking aid grip", "pending", None),
        ("fu-6", "pt-2", "vs-2", 2, "Monthly child growth check", "pending", None),
        ("fu-7", "pt-8", "vs-7", 5, "Iron-rich diet follow-up", "pending", None),
        ("fu-8", "pt-6", "vs-6", 8, "Postnatal home check", "pending", None),
        ("fu-9", "pt-1", "vs-1", -3, "Confirm water filter usage", "completed", now - timedelta(days=2)),
        ("fu-10", "pt-4", "vs-13", 0, "Morning nutrition check", "completed", now),
    ]
    for key, pt_key, vs_key, offset, reason, st, comp_at in followups_spec:
        fid = u(key)
        if not db.session.get(FollowUp, fid):
            db.session.add(
                FollowUp(
                    id=fid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    patient_id=u(pt_key),
                    visit_id=u(vs_key),
                    due_date=d(offset),
                    reason=reason,
                    status=st,
                    completed_at=comp_at,
                    created_at=now,
                    updated_at=now,
                )
            )

    referrals_spec = [
        ("rf-1", "pt-3", "vs-3", "Nandipur PHC", "Routine BP screening", -2, "Pending", "Carry prior notes"),
        ("rf-2", "pt-9", "vs-8", "Kesarwadi Sub-Center", "Scheduled immunization", 1, "Accepted", "Morning hours"),
        ("rf-3", "pt-10", "vs-9", "Chandanpur Wellness Clinic", "Routine antenatal check", -5, "Completed", "Completed visit"),
    ]
    for key, pt_key, vs_key, fac, reason, offset, st, notes in referrals_spec:
        rid = u(key)
        if not db.session.get(Referral, rid):
            db.session.add(
                Referral(
                    id=rid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    patient_id=u(pt_key),
                    visit_id=u(vs_key),
                    referred_to=fac,
                    reason=reason,
                    referral_date=d(offset),
                    status=st,
                    notes=notes,
                    created_at=now,
                    updated_at=now,
                )
            )
            db.session.add(
                ReferralEvent(
                    id=u(f"{key}-ev1"),
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    referral_id=rid,
                    from_status=None,
                    to_status=st,
                    note="Initial referral record",
                    created_at=now,
                    updated_at=now,
                )
            )

    edu_spec = [
        ("ed-1", "hh-2", "vs-4", "hygiene", -5, 5, "Covered water storage"),
        ("ed-2", "hh-4", "vs-14", "hygiene", -8, 6, "Handwashing session"),
        ("ed-3", "hh-1", "vs-1", "nutrition", -10, 4, "Balanced diet discussion"),
    ]
    for key, hh_key, vs_key, topic, offset, count, notes in edu_spec:
        eid = u(key)
        if not db.session.get(EducationActivity, eid):
            db.session.add(
                EducationActivity(
                    id=eid,
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    household_id=u(hh_key),
                    visit_id=u(vs_key),
                    topic=topic,
                    activity_date=d(offset),
                    participants_count=count,
                    notes=notes,
                    created_at=now,
                    updated_at=now,
                )
            )

    # 2 fictional demo issues: 1 resolved, 1 submitted with review overdue
    auth_l1 = "11111111-1111-4111-8111-111111111101"
    iss1_id = u("iss-1")
    if not db.session.get(Issue, iss1_id):
        db.session.add(
            Issue(
                id=iss1_id,
                owner_id=owner_id,
                server_seq=next_server_seq(),
                reference_no="ISS-0001",
                patient_id=u("pt-5"),
                household_id=u("hh-3"),
                category="assistive_device_damaged_or_lost",
                device_type="hearing_aid",
                problem="Broken",
                title="Hearing aid casing cracked (demo)",
                description="Ear-hook piece cracked during daily use; sound cutting out.",
                priority="normal",
                status="resolved",
                escalation_level=1,
                authority_id=auth_l1,
                letter_text="Demo letter for ISS-0001: Hearing aid repair request for HH-0003 (Kesarwadi).",
                consent_to_share=True,
                consent_by="patient",
                consent_at=now - timedelta(days=9),
                review_date=d(-2),
                submitted_at=now - timedelta(days=9),
                resolved_at=now - timedelta(days=3),
                resolution_note="Replacement ear-hook fitted at Nandipur PHC.",
                patient_confirmed_resolved=True,
                created_at=now - timedelta(days=9),
                updated_at=now - timedelta(days=3),
            )
        )
        for ev_key, ev_type, f_st, t_st, note, age_days in [
            ("iss1-ev1", "created", None, "draft", "Issue recorded", 9),
            ("iss1-ev2", "submitted", "draft", "submitted", "Submitted to Level 1", 9),
            ("iss1-ev3", "authority_response", "submitted", "acknowledged", "PHC technician scheduled check", 6),
            ("iss1-ev4", "resolved", "acknowledged", "resolved", "Patient confirmed device works clearly", 3),
        ]:
            ts = now - timedelta(days=age_days)
            db.session.add(
                IssueEvent(
                    id=u(ev_key),
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    issue_id=iss1_id,
                    type=ev_type,
                    from_status=f_st,
                    to_status=t_st,
                    note=note,
                    created_at=ts,
                    updated_at=ts,
                )
            )
        raw1, w1, h1, sha1 = _make_placeholder_jpeg("DEMO DEVICE PHOTO 1", (15, 118, 110))
        att1_id = u("att-1")
        db.session.add(
            Attachment(
                id=att1_id,
                owner_id=owner_id,
                server_seq=next_server_seq(),
                issue_id=iss1_id,
                kind="evidence",
                mime="image/jpeg",
                size_bytes=len(raw1),
                sha256=sha1,
                width=w1,
                height=h1,
                caption="Demo placeholder photo of device",
                created_at=now - timedelta(days=9),
                updated_at=now - timedelta(days=9),
            )
        )
        db.session.add(
            AttachmentBlob(id=att1_id, owner_id=owner_id, data=raw1, created_at=now - timedelta(days=9))
        )

    iss2_id = u("iss-2")
    if not db.session.get(Issue, iss2_id):
        db.session.add(
            Issue(
                id=iss2_id,
                owner_id=owner_id,
                server_seq=next_server_seq(),
                reference_no="ISS-0002",
                patient_id=u("pt-11"),
                household_id=u("hh-6"),
                category="assistive_device_damaged_or_lost",
                device_type="walking_aid",
                problem="Needs repair",
                title="Walking aid rubber tip worn out (demo)",
                description="Rubber grip at base is worn smooth; slips on wet floor.",
                priority="high",
                status="submitted",
                escalation_level=1,
                authority_id=auth_l1,
                letter_text="Demo letter for ISS-0002: Walking aid grip replacement for HH-0006 (Chandanpur).",
                consent_to_share=True,
                consent_by="patient",
                consent_at=now - timedelta(days=5),
                review_date=d(-2),  # Review overdue!
                submitted_at=now - timedelta(days=5),
                created_at=now - timedelta(days=5),
                updated_at=now - timedelta(days=5),
            )
        )
        for ev_key, ev_type, f_st, t_st, note in [
            ("iss2-ev1", "created", None, "draft", "Issue recorded"),
            ("iss2-ev2", "submitted", "draft", "submitted", "Submitted to Level 1"),
        ]:
            ts = now - timedelta(days=5)
            db.session.add(
                IssueEvent(
                    id=u(ev_key),
                    owner_id=owner_id,
                    server_seq=next_server_seq(),
                    issue_id=iss2_id,
                    type=ev_type,
                    from_status=f_st,
                    to_status=t_st,
                    note=note,
                    created_at=ts,
                    updated_at=ts,
                )
            )
        raw2, w2, h2, sha2 = _make_placeholder_jpeg("DEMO DEVICE PHOTO 2", (3, 105, 161))
        att2_id = u("att-2")
        db.session.add(
            Attachment(
                id=att2_id,
                owner_id=owner_id,
                server_seq=next_server_seq(),
                issue_id=iss2_id,
                kind="evidence",
                mime="image/jpeg",
                size_bytes=len(raw2),
                sha256=sha2,
                width=w2,
                height=h2,
                caption="Demo placeholder photo of walking aid",
                created_at=now - timedelta(days=5),
                updated_at=now - timedelta(days=5),
            )
        )
        db.session.add(
            AttachmentBlob(id=att2_id, owner_id=owner_id, data=raw2, created_at=now - timedelta(days=5))
        )

    db.session.commit()
    return {"seeded": True}
