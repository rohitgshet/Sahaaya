from flask import Blueprint, jsonify
from flask_jwt_extended import jwt_required
from app.models import Area

areas_bp = Blueprint("areas", __name__, url_prefix="/api/areas")


@areas_bp.route("", methods=["GET"])
@jwt_required(optional=True)
def list_areas():
    """List seeded villages and health centres for dropdowns."""
    areas = Area.query.order_by(Area.district, Area.name).all()
    return jsonify({"areas": [a.to_dict() for a in areas]}), 200
