import atexit
import logging
from flask import Flask, jsonify, make_response, request
from werkzeug.exceptions import HTTPException
from config import Config
from app.db import create_pool, run_migrations


def create_app(config_class=Config) -> Flask:
    """Flask application factory for SAHAAYA Phase 2 API."""
    app = Flask(__name__)
    app.config.from_object(config_class)

    if not app.logger.handlers:
        logging.basicConfig(level=logging.INFO)

    pool = create_pool(app.config["DATABASE_URL"])
    app.extensions["pg_pool"] = pool
    atexit.register(pool.close)

    applied = run_migrations(pool)
    if applied:
        app.logger.info("Applied DB migrations: %s", applied)

    from app.auth import auth_bp
    from app.routes import bp

    app.register_blueprint(auth_bp)
    app.register_blueprint(bp)

    @app.before_request
    def handle_cors_preflight():
        if request.method == "OPTIONS":
            resp = make_response("", 204)
            return resp

    @app.after_request
    def apply_headers(response):
        origin = request.headers.get("Origin")
        allowed = app.config.get("CORS_ALLOWED_ORIGINS") or []
        if origin and origin in allowed:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.errorhandler(HTTPException)
    def handle_http_exception(err: HTTPException):
        return jsonify({"error": err.description or err.name}), err.code

    @app.errorhandler(Exception)
    def handle_unexpected_exception(err: Exception):
        app.logger.exception("Unhandled server error: %s", type(err).__name__)
        return jsonify({"error": "Internal server error"}), 500

    return app
