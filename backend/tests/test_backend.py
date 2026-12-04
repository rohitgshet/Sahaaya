from app.models import Area, AshaAssignment, Role, User


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.get_json() == {"status": "ok", "phase": 1}


def test_seed_creates_roles_areas_and_users(app):
    with app.app_context():
        assert Role.query.count() == 3
        assert Area.query.count() == 4
        assert User.query.count() == 4
        assert AshaAssignment.query.count() == 3

        sup = User.query.filter_by(email="supervisor@sahaaya.org").first()
        assert sup is not None and sup.role.name == "supervisor"
        assert sup.check_password("password123")


def test_register_always_assigns_public_role(client):
    resp = client.post(
        "/api/auth/register",
        json={
            "email": "citizen@example.org",
            "password": "mypassword",
            "full_name": "Citizen One",
            "role": "supervisor",  # ignored by server
        },
    )
    assert resp.status_code == 201
    data = resp.get_json()
    assert data["user"]["role"] == "public"
    assert "access_token" in data

    # Duplicate email returns 409
    dup = client.post(
        "/api/auth/register",
        json={
            "email": "citizen@example.org",
            "password": "mypassword",
            "full_name": "Citizen Dup",
        },
    )
    assert dup.status_code == 409


def test_login_and_me(client):
    bad = client.post(
        "/api/auth/login",
        json={"email": "asha1@sahaaya.org", "password": "wrong"},
    )
    assert bad.status_code == 401

    ok = client.post(
        "/api/auth/login",
        json={"email": "asha1@sahaaya.org", "password": "password123"},
    )
    assert ok.status_code == 200
    token = ok.get_json()["access_token"]
    assert ok.get_json()["user"]["role"] == "asha"

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.get_json()["user"]["email"] == "asha1@sahaaya.org"


def test_areas_list(client):
    resp = client.get("/api/areas")
    assert resp.status_code == 200
    names = [a["name"] for a in resp.get_json()["areas"]]
    assert "Nandipur PHC" in names
    assert "Kesarwadi" in names
