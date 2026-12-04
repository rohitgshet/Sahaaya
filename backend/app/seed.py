import uuid
from app.models import Area, AshaAssignment, Role, User, db


def _seed_uuid(key: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"sahaaya.seed.{key}"))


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

    # Assign areas to the 2 ASHA workers (area-4 left unassigned to test supervisor fallback)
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
