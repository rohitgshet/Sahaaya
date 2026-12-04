import json
import uuid
from datetime import date, datetime, timedelta, timezone
from app.db import connect_db


def _seed_uuid(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"sahaaya.demo.{key}"))


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def seed_database(db_path: str) -> dict:
    """Idempotently populate demonstration data relative to today's local date."""
    conn = connect_db(db_path)
    today = date.today()
    ts = _now_iso()

    def d(offset_days: int) -> str:
        return (today + timedelta(days=offset_days)).isoformat()

    households = [
        (_seed_uuid("hh-1"), "HH-0001", "Lakshmi Devi", "Nandipur", "9800011001", 4),
        (_seed_uuid("hh-2"), "HH-0002", "Ramesh Verma", "Nandipur", "9800011002", 5),
        (_seed_uuid("hh-3"), "HH-0003", "Savitri Bai", "Kesarwadi", "", 3),
        (_seed_uuid("hh-4"), "HH-0004", "Mahesh Patel", "Kesarwadi", "9800011004", 6),
        (_seed_uuid("hh-5"), "HH-0005", "Anita Kumari", "Chandanpur", "9800011005", 2),
        (_seed_uuid("hh-6"), "HH-0006", "Gopal Das", "Chandanpur", "9800011006", 4),
    ]

    patients = [
        (_seed_uuid("pt-1"), _seed_uuid("hh-1"), "Lakshmi Devi", 34, "Female", "9800011001", "Routine maternal wellness check"),
        (_seed_uuid("pt-2"), _seed_uuid("hh-1"), "Aarav Devi", 4, "Male", "", "Growth monitoring"),
        (_seed_uuid("pt-3"), _seed_uuid("hh-2"), "Ramesh Verma", 58, "Male", "9800011002", "Blood pressure awareness follow-up"),
        (_seed_uuid("pt-4"), _seed_uuid("hh-2"), "Sunita Verma", 52, "Female", "9800011002", "Nutrition counseling"),
        (_seed_uuid("pt-5"), _seed_uuid("hh-3"), "Savitri Bai", 67, "Female", "", "Mobility and hydration check"),
        (_seed_uuid("pt-6"), _seed_uuid("hh-3"), "Kiran Bai", 26, "Female", "", "Postnatal support"),
        (_seed_uuid("pt-7"), _seed_uuid("hh-4"), "Mahesh Patel", 41, "Male", "9800011004", "General check-in"),
        (_seed_uuid("pt-8"), _seed_uuid("hh-4"), "Meena Patel", 38, "Female", "9800011004", "Iron-rich diet guidance"),
        (_seed_uuid("pt-9"), _seed_uuid("hh-4"), "Riya Patel", 1, "Female", "", "Immunization schedule reminder"),
        (_seed_uuid("pt-10"), _seed_uuid("hh-5"), "Anita Kumari", 29, "Female", "9800011005", "Prenatal wellness check"),
        (_seed_uuid("pt-11"), _seed_uuid("hh-6"), "Gopal Das", 63, "Male", "9800011006", "Foot care and hydration notes"),
        (_seed_uuid("pt-12"), _seed_uuid("hh-6"), "Pooja Das", 19, "Female", "", "Adolescent nutrition awareness"),
    ]

    visits = [
        (_seed_uuid("vs-1"), _seed_uuid("hh-1"), _seed_uuid("pt-1"), d(-10), "Routine check", "Energy levels good", json.dumps(["Hand hygiene", "Balanced diet"]), "Scheduled next check"),
        (_seed_uuid("vs-2"), _seed_uuid("hh-1"), _seed_uuid("pt-2"), d(-7), "Child growth check", "Active and playful", json.dumps(["Clean drinking water"]), "Appetite normal"),
        (_seed_uuid("vs-3"), _seed_uuid("hh-2"), _seed_uuid("pt-3"), d(-6), "Follow-up", "Asked about salt reduction", json.dumps(["Low-salt diet"]), "Wants printed guide"),
        (_seed_uuid("vs-4"), _seed_uuid("hh-2"), None, d(-5), "Household sanitation", "Water storage covered", json.dumps(["Safe water storage", "Mosquito prevention"]), "Whole household attended"),
        (_seed_uuid("vs-5"), _seed_uuid("hh-3"), _seed_uuid("pt-5"), d(-4), "Elder wellness", "Walking with cane", json.dumps(["Hydration"]), "Family caregiver present"),
        (_seed_uuid("vs-6"), _seed_uuid("hh-3"), _seed_uuid("pt-6"), d(-3), "Postnatal check", "Resting well", json.dumps(["Exclusive breastfeeding"]), "No concerns raised"),
        (_seed_uuid("vs-7"), _seed_uuid("hh-4"), _seed_uuid("pt-8"), d(-3), "Nutrition check", "Using leafy greens daily", json.dumps(["Iron-rich foods"]), "Good adherence"),
        (_seed_uuid("vs-8"), _seed_uuid("hh-4"), _seed_uuid("pt-9"), d(-2), "Immunization reminder", "Card reviewed", json.dumps(["Immunization schedule"]), "Clinic visit planned"),
        (_seed_uuid("vs-9"), _seed_uuid("hh-5"), _seed_uuid("pt-10"), d(-2), "Maternal check", "Comfortable and hydrated", json.dumps(["Rest & nutrition"]), "Next visit set"),
        (_seed_uuid("vs-10"), _seed_uuid("hh-6"), _seed_uuid("pt-11"), d(-1), "Routine check", "Checked footwear", json.dumps(["Daily foot care"]), "Advised shaded rest"),
        (_seed_uuid("vs-11"), _seed_uuid("hh-6"), _seed_uuid("pt-12"), d(-1), "Nutrition check", "Discussed meal timing", json.dumps(["Balanced diet"]), "Engaged well"),
        (_seed_uuid("vs-12"), _seed_uuid("hh-1"), _seed_uuid("pt-1"), d(0), "Follow-up", "Morning check completed", json.dumps(["Clean drinking water"]), "Visited today"),
        (_seed_uuid("vs-13"), _seed_uuid("hh-2"), _seed_uuid("pt-4"), d(0), "Nutrition check", "Discussed meal prep", json.dumps(["Balanced diet"]), "Visited today"),
        (_seed_uuid("vs-14"), _seed_uuid("hh-4"), None, d(-8), "Household awareness", "Discussed seasonal hygiene", json.dumps(["Hand hygiene"]), "Whole family present"),
        (_seed_uuid("vs-15"), _seed_uuid("hh-5"), _seed_uuid("pt-10"), d(-12), "Initial intake", "Baseline household info", json.dumps(["Emergency contacts"]), "First visit"),
    ]

    follow_ups = [
        # Overdue
        (_seed_uuid("fu-1"), _seed_uuid("pt-5"), _seed_uuid("vs-5"), d(-4), "Check hydration & mobility support", "pending", None),
        (_seed_uuid("fu-2"), _seed_uuid("pt-3"), _seed_uuid("vs-3"), d(-2), "Review low-salt meal plan", "pending", None),
        (_seed_uuid("fu-3"), _seed_uuid("pt-9"), _seed_uuid("vs-8"), d(-1), "Confirm immunization clinic visit", "pending", None),
        # Due today
        (_seed_uuid("fu-4"), _seed_uuid("pt-10"), _seed_uuid("vs-9"), d(0), "Prenatal wellness check-in", "pending", None),
        (_seed_uuid("fu-5"), _seed_uuid("pt-11"), _seed_uuid("vs-10"), d(0), "Follow up on foot care routine", "pending", None),
        # Upcoming
        (_seed_uuid("fu-6"), _seed_uuid("pt-2"), _seed_uuid("vs-2"), d(2), "Monthly child growth check", "pending", None),
        (_seed_uuid("fu-7"), _seed_uuid("pt-8"), _seed_uuid("vs-7"), d(5), "Iron-rich diet follow-up", "pending", None),
        (_seed_uuid("fu-8"), _seed_uuid("pt-6"), _seed_uuid("vs-6"), d(8), "Postnatal home check", "pending", None),
        # Completed
        (_seed_uuid("fu-9"), _seed_uuid("pt-1"), _seed_uuid("vs-1"), d(-3), "Confirm water filter usage", "completed", d(-2) + "T10:00:00Z"),
        (_seed_uuid("fu-10"), _seed_uuid("pt-4"), _seed_uuid("vs-13"), d(0), "Morning nutrition check", "completed", d(0) + "T09:30:00Z"),
    ]

    referrals = [
        (_seed_uuid("rf-1"), _seed_uuid("pt-3"), _seed_uuid("vs-3"), "Nandipur PHC", "Routine BP screening", d(-2), "pending", "Carry prior notes"),
        (_seed_uuid("rf-2"), _seed_uuid("pt-9"), _seed_uuid("vs-8"), "Kesarwadi Sub-Center", "Scheduled immunization", d(1), "pending", "Morning hours"),
        (_seed_uuid("rf-3"), _seed_uuid("pt-10"), _seed_uuid("vs-9"), "Chandanpur Wellness Clinic", "Routine antenatal check", d(-5), "completed", "Completed visit"),
    ]

    education_activities = [
        (_seed_uuid("ed-1"), _seed_uuid("hh-2"), "Safe Water & Monsoon Hygiene", d(-5), 5, "Demonstrated covered storage"),
        (_seed_uuid("ed-2"), _seed_uuid("hh-4"), "Handwashing & Kitchen Hygiene", d(-8), 6, "Interactive family session"),
        (_seed_uuid("ed-3"), None, "Community Nutrition Circle", d(-3), 12, "Group awareness session at Chandanpur"),
    ]

    try:
        conn.executemany(
            """
            INSERT OR IGNORE INTO households
            (id, household_code, head_name, village, contact, member_count, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], ts, ts) for r in households],
        )
        conn.executemany(
            """
            INSERT OR IGNORE INTO patients
            (id, household_id, full_name, age, gender, contact, notes, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], r[6], ts, ts) for r in patients],
        )
        conn.executemany(
            """
            INSERT OR IGNORE INTO visits
            (id, household_id, patient_id, visit_date, purpose, observations, education_topics, notes, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], ts, ts) for r in visits],
        )
        conn.executemany(
            """
            INSERT OR IGNORE INTO follow_ups
            (id, patient_id, visit_id, due_date, reason, status, completed_at, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], r[6], ts, ts) for r in follow_ups],
        )
        conn.executemany(
            """
            INSERT OR IGNORE INTO referrals
            (id, patient_id, visit_id, referred_to, reason, referral_date, status, notes, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], ts, ts) for r in referrals],
        )
        conn.executemany(
            """
            INSERT OR IGNORE INTO education_activities
            (id, household_id, topic, activity_date, participants_count, notes, created_at, updated_at, deleted)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            [(r[0], r[1], r[2], r[3], r[4], r[5], ts, ts) for r in education_activities],
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "households": len(households),
        "patients": len(patients),
        "visits": len(visits),
        "follow_ups": len(follow_ups),
        "referrals": len(referrals),
        "education_activities": len(education_activities),
    }


if __name__ == "__main__":
    from config import Config
    from app.db import init_db

    init_db(Config.DATABASE_PATH)
    counts = seed_database(Config.DATABASE_PATH)
    print(f"Seeded database: {counts}")
