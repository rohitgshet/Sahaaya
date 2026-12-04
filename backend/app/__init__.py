import os
from pathlib import Path
from flask import Flask, jsonify
from flask_cors import CORS
from flask_jwt_extended import JWTManager
from flask_migrate import Migrate
from sqlalchemy import inspect
from werkzeug.exceptions import HTTPException

from app.config import Config
from app.models import db

migrate = Migrate()
jwt = JWTManager()


def create_app(config_class=Config) -> Flask:
    """Flask application factory for SAHAAYA."""
    app = Flask(__name__)
    app.config.from_object(config_class)

    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)
    if not os.environ.get("VERCEL"):
        Path(app.instance_path).mkdir(parents=True, exist_ok=True)

    db.init_app(app)
    migrate.init_app(app, db)
    jwt.init_app(app)
    CORS(
        app,
        resources={r"/api/*": {"origins": app.config["CORS_ORIGINS"]}},
        supports_credentials=False,
    )

    from app.areas import areas_bp
    from app.auth import auth_bp
    from app.issues import issues_bp
    from app.sync import sync_bp

    app.register_blueprint(auth_bp)
    app.register_blueprint(areas_bp)
    app.register_blueprint(issues_bp)
    app.register_blueprint(sync_bp)

    @app.route("/", methods=["GET"])
    def api_root():
        return (
            jsonify(
                {
                    "service": "SAHAAYA API",
                    "status": "ok",
                    "frontend_url": "http://localhost:5173",
                    "health_url": "/api/health",
                }
            ),
            200,
        )

    @app.route("/api/health", methods=["GET"])
    def health():
        return jsonify({"status": "ok", "phase": 3}), 200

    @app.cli.command("seed")
    def seed_command():
        """Seed roles, areas, authorities, supervisor, ASHA workers, and public user."""
        from app.seed import load_authorities, seed_data

        auth_count = load_authorities(app.config["AUTHORITIES_PATH"])
        counts = seed_data()
        print(f"Seeded: {counts}, authorities: {auth_count}")

    with app.app_context():
        try:
            if os.environ.get("VERCEL") and not app.config.get("TESTING"):
                db.create_all()
                from app.seed import load_authorities, seed_data

                load_authorities(app.config["AUTHORITIES_PATH"])
                seed_data()
            elif inspect(db.engine).has_table("authorities"):
                from app.seed import load_authorities

                load_authorities(app.config["AUTHORITIES_PATH"])
        except Exception:
            pass

    @app.errorhandler(HTTPException)
    def handle_http_err(err: HTTPException):
        return jsonify({"error": err.description or err.name}), err.code

    @app.errorhandler(Exception)
    def handle_unexpected(err: Exception):
        app.logger.exception("Unhandled error: %s", type(err).__name__)
        return jsonify({"error": "Internal server error"}), 500

    return app
