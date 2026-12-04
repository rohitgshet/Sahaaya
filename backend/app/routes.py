import json
import re
from datetime import datetime, timezone
from flask import Blueprint, current_app, jsonify, render_template, request
from app.db import get_db

bp = Blueprint("main", __name__)

ENTITIES = (
    "households",
    "patients",
    "visits",
    "follow_ups",
    "referrals",
    "education_activities",
)

_ISO_TS_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$"
)


def _server_time() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


@bp.route("/")
def index():
    """Serve the single HTML shell."""
    return render_template("index.html")


@bp.route("/api/health", methods=["GET"])
def health():
    """Health check endpoint verifying DB connectivity."""
    db = get_db()
    db.execute("SELECT 1").fetchone()
    return jsonify({"status": "ok", "phase": 1, "server_time": _server_time()}), 200


@bp.route("/api/changes", methods=["GET"])
def get_changes():
    """Return all non-deleted records changed after `since`, grouped by entity."""
    since_raw = request.args.get("since", "0").strip()
    if len(since_raw) > 64:
        return jsonify({"error": "Invalid 'since' parameter"}), 400

    use_since_filter = False
    if since_raw not in ("", "0"):
        if not _ISO_TS_RE.match(since_raw):
            return jsonify(
                {"error": "Invalid 'since' timestamp; expected '0' or ISO-8601"}
            ), 400
        use_since_filter = True

    db = get_db()
    changes = {}
    counts = {}

    for entity in ENTITIES:
        if use_since_filter:
            rows = db.execute(
                f"SELECT * FROM {entity} WHERE deleted = 0 AND updated_at > ? ORDER BY updated_at ASC",
                (since_raw,),
            ).fetchall()
        else:
            rows = db.execute(
                f"SELECT * FROM {entity} WHERE deleted = 0 ORDER BY created_at ASC"
            ).fetchall()

        records = []
        for row in rows:
            item = dict(row)
            if entity == "visits" and isinstance(item.get("education_topics"), str):
                try:
                    item["education_topics"] = json.loads(item["education_topics"])
                except ValueError:
                    item["education_topics"] = []
            records.append(item)

        changes[entity] = records
        counts[entity] = len(records)

    current_app.logger.info("api/changes served counts=%s", counts)
    return (
        jsonify(
            {
                "since": since_raw or "0",
                "server_time": _server_time(),
                "changes": changes,
            }
        ),
        200,
    )
