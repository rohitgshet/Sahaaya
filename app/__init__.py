import logging
from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException
from config import Config
from app.db import close_db, init_db
from app.seed import seed_database
from app.routes import bp


def create_app(config_class=Config) -> Flask:
    """Flask application factory for SAHAAYA."""
    app = Flask(__name__)
    app.config.from_object(config_class)

    if not app.logger.handlers:
        logging.basicConfig(level=logging.INFO)

    init_db(app.config["DATABASE_PATH"])
    if app.config.get("AUTO_SEED", False):
        counts = seed_database(app.config["DATABASE_PATH"])
        app.logger.info("Auto-seed completed counts=%s", counts)

    app.teardown_appcontext(close_db)
    app.register_blueprint(bp)

    @app.after_request
    def apply_security_headers(response):
        response.headers["Content-Security-Policy"] = "default-src 'self'"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.errorhandler(HTTPException)
    def handle_http_exception(err: HTTPException):
        if request.path.startswith("/api/"):
            return jsonify({"error": err.description or err.name}), err.code
        return err

    @app.errorhandler(Exception)
    def handle_unexpected_exception(err: Exception):
        app.logger.exception("Unhandled server error: %s", type(err).__name__)
        if request.path.startswith("/api/"):
            return jsonify({"error": "Internal server error"}), 500
        return jsonify({"error": "Internal server error"}), 500

    return app
