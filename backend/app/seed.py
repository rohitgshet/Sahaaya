import json
import uuid
from datetime import date, datetime, timedelta, timezone
from psycopg import Connection


def _user_seed_uuid(owner_id: str, key: str) -> str:
    """Generate deterministic UUID scoped to owner_id for idempotent per-user seeding."""
    return str(uuid.uuid5(uuid.UUID(str(owner_id)), f"sahaaya.demo.{key}"))


def seed_for_user(conn: Connection, owner_id: str) -> dict:
    """Idempotently load fictional demonstration data for a single authenticated user."""
    today = date.today()
    ts = datetime.now(timezone.utc)

    def d(offset_days: int) -> str:
        return (today + timedelta(days=offset_days)).isoformat()

    def u(key: str) -> str:
        return _user_seed_uuid(owner_id, key)

    households = [
        (u("hh-1"), "HH-0001", "Lakshmi Devi", "Nandipur", "9800011001", 4),
        (u("hh-2"), "HH-0002", "Ramesh Verma", "Nandipur", "9800011002", 5),
        (u("hh-3"), "HH-0003", "Savitri Bai", "Kesarwadi", "", 3),
        (u("hh-4"), "HH-0004", "Mahesh Patel", "Kesarwadi", "9800011004", 6),
        (u("hh-5"), "HH-0005", "Anita Kumari", "Chandanpur", "9800011005", 2),
        (u("hh-6"), "HH-0006", "Gopal Das", "Chandanpur", "9800011006", 4),
    ]

    patients = [
        (u("pt-1"), u("hh-1"), "Lakshmi Devi", 34, "Female", "9800011001", "Routine maternal wellness check"),
        (u("pt-2"), u("hh-1"), "Aarav Devi", 4, "Male", "", "Growth monitoring"),
        (u("pt-3"), u("hh-2"), "Ramesh Verma", 58, "Male", "9800011002", "Blood pressure awareness follow-up"),
        (u("pt-4"), u("hh-2"), "Sunita Verma", 52, "Female", "9800011002", "Nutrition counseling"),
        (u("pt-5"), u("hh-3"), "Savitri Bai", 67, "Female", "", "Mobility and hydration check"),
        (u("pt-6"), u("hh-3"), "Kiran Bai", 26, "Female", "", "Postnatal support"),
        (u("pt-7"), u("hh-4"), "Mahesh Patel", 41, "Male", "9800011004", "General check-in"),
        (u("pt-8"), u("hh-4"), "Meena Patel", 38, "Female", "9800011004", "Iron-rich diet guidance"),
        (u("pt-9"), u("hh-4"), "Riya Patel", 1, "Female", "", "Immunization schedule reminder"),
        (u("pt-10"), u("hh-5"), "Anita Kumari", 29, "Female", "9800011005", "Prenatal wellness check"),
        (u("pt-11"), u("hh-6"), "Gopal Das", 63, "Male", "9800011006", "Foot care and hydration notes"),
        (u("pt-12"), u("hh-6"), "Pooja Das", 19, "Female", "", "Adolescent nutrition awareness"),
    ]

    visits = [
        (u("vs-1"), u("hh-1"), u("pt-1"), d(-10), "Routine check", "Energy levels good", ["Hand hygiene", "Balanced diet"], "Scheduled next check"),
        (u("vs-2"), u("hh-1"), u("pt-2"), d(-7), "Child growth check", "Active and playful", ["Clean drinking water"], "Appetite normal"),
        (u("vs-3"), u("hh-2"), u("pt-3"), d(-6), "Follow-up", "Asked about salt reduction", ["Low-salt diet"], "Wants printed guide"),
        (u("vs-4"), u("hh-2"), None, d(-5), "Household sanitation", "Water storage covered", ["Safe water storage", "Mosquito prevention"], "Whole household attended"),
        (u("vs-5"), u("hh-3"), u("pt-5"), d(-4), "Elder wellness", "Walking with cane", ["Hydration"], "Family caregiver present"),
        (u("vs-6"), u("hh-3"), u("pt-6"), d(-3), "Postnatal check", "Resting well", ["Exclusive breastfeeding"], "No concerns raised"),
        (u("vs-7"), u("hh-4"), u("pt-8"), d(-3), "Nutrition check", "Using leafy greens daily", ["Iron-rich foods"], "Good adherence"),
        (u("vs-8"), u("hh-4"), u("pt-9"), d(-2), "Immunization reminder", "Card reviewed", ["Immunization schedule"], "Clinic visit planned"),
        (u("vs-9"), u("hh-5"), u("pt-10"), d(-2), "Maternal check", "Comfortable and hydrated", ["Rest & nutrition"], "Next visit set"),
        (u("vs-10"), u("hh-6"), u("pt-11"), d(-1), "Routine check", "Checked footwear", ["Daily foot care"], "Advised shaded rest"),
        (u("vs-11"), u("hh-6"), u("pt-12"), d(-1), "Nutrition check", "Discussed meal timing", ["Balanced diet"], "Engaged well"),
        (u("vs-12"), u("hh-1"), u("pt-1"), d(0), "Follow-up", "Morning check completed", ["Clean drinking water"], "Visited today"),
        (u("vs-13"), u("hh-2"), u("pt-4"), d(0), "Nutrition check", "Discussed meal prep", ["Balanced diet"], "Visited today"),
        (u("vs-14"), u("hh-4"), None, d(-8), "Household awareness", "Discussed seasonal hygiene", ["Hand hygiene"], "Whole family present"),
        (u("vs-15"), u("hh-5"), u("pt-10"), d(-12), "Initial intake", "Baseline household info", ["Emergency contacts"], "First visit"),
    ]

    follow_ups = [
        (u("fu-1"), u("pt-5"), u("vs-5"), d(-4), "Check hydration & mobility support", "pending", None),
        (u("fu-2"), u("pt-3"), u("vs-3"), d(-2), "Review low-salt meal plan", "pending", None),
        (u("fu-3"), u("pt-9"), u("vs-8"), d(-1), "Confirm immunization clinic visit", "pending", None),
        (u("fu-4"), u("pt-10"), u("vs-9"), d(0), "Prenatal wellness check-in", "pending", None),
        (u("fu-5"), u("pt-11"), u("vs-10"), d(0), "Follow up on foot care routine", "pending", None),
        (u("fu-6"), u("pt-2"), u("vs-2"), d(2), "Monthly child growth check", "pending", None),
        (u("fu-7"), u("pt-8"), u("vs-7"), d(5), "Iron-rich diet follow-up", "pending", None),
        (u("fu-8"), u("pt-6"), u("vs-6"), d(8), "Postnatal home check", "pending", None),
        (u("fu-9"), u("pt-1"), u("vs-1"), d(-3), "Confirm water filter usage", "completed", ts - timedelta(days=2)),
        (u("fu-10"), u("pt-4"), u("vs-13"), d(0), "Morning nutrition check", "completed", ts),
    ]

    referrals = [
        (u("rf-1"), u("pt-3"), u("vs-3"), "Nandipur PHC", "Routine BP screening", d(-2), "pending", "Carry prior notes"),
        (u("rf-2"), u("pt-9"), u("vs-8"), "Kesarwadi Sub-Center", "Scheduled immunization", d(1), "pending", "Morning hours"),
        (u("rf-3"), u("pt-10"), u("vs-9"), "Chandanpur Wellness Clinic", "Routine antenatal check", d(-5), "completed", "Completed visit"),
    ]

    education_activities = [
        (u("ed-1"), u("hh-2"), "Safe Water & Monsoon Hygiene", d(-5), 5, "Demonstrated covered storage"),
        (u("ed-2"), u("hh-4"), "Handwashing & Kitchen Hygiene", d(-8), 6, "Interactive family session"),
        (u("ed-3"), None, "Community Nutrition Circle", d(-3), 12, "Group awareness session at Chandanpur"),
    ]

    with conn.transaction():
        for r in households:
            conn.execute(
                """
                INSERT INTO households
                (id, owner_id, household_code, head_name, village, contact, member_count, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], ts, ts),
            )
        for r in patients:
            conn.execute(
                """
                INSERT INTO patients
                (id, owner_id, household_id, full_name, age, gender, contact, notes, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], r[6], ts, ts),
            )
        for r in visits:
            conn.execute(
                """
                INSERT INTO visits
                (id, owner_id, household_id, patient_id, visit_date, purpose, observations, education_topics, notes, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], json.dumps(r[6]), r[7], ts, ts),
            )
        for r in follow_ups:
            conn.execute(
                """
                INSERT INTO follow_ups
                (id, owner_id, patient_id, visit_id, due_date, reason, status, completed_at, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], r[6], ts, ts),
            )
        for r in referrals:
            conn.execute(
                """
                INSERT INTO referrals
                (id, owner_id, patient_id, visit_id, referred_to, reason, referral_date, status, notes, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], r[6], r[7], ts, ts),
            )
        for r in education_activities:
            conn.execute(
                """
                INSERT INTO education_activities
                (id, owner_id, household_id, topic, activity_date, participants_count, notes, created_at, updated_at, deleted)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                ON CONFLICT (id) DO NOTHING
                """,
                (r[0], owner_id, r[1], r[2], r[3], r[4], r[5], ts, ts),
            )

    return {
        "households": len(households),
        "patients": len(patients),
        "visits": len(visits),
        "follow_ups": len(follow_ups),
        "referrals": len(referrals),
        "education_activities": len(education_activities),
    }
