import uuid
from datetime import datetime, timezone
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import check_password_hash, generate_password_hash

db = SQLAlchemy()


def new_uuid() -> str:
    """Return a string UUID (portable across SQLite and PostgreSQL)."""
    return str(uuid.uuid4())


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Role(db.Model):
    __tablename__ = "roles"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(32), unique=True, nullable=False)  # public, asha, supervisor


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    email = db.Column(db.String(254), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(256), nullable=False)
    full_name = db.Column(db.String(120), nullable=False)
    role_id = db.Column(db.Integer, db.ForeignKey("roles.id"), nullable=False)
    district = db.Column(db.String(100), nullable=False, default="Sahyadri")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)

    role = db.relationship("Role", lazy="joined")

    def set_password(self, raw_password: str) -> None:
        self.password_hash = generate_password_hash(raw_password)

    def check_password(self, raw_password: str) -> bool:
        return check_password_hash(self.password_hash, raw_password)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "email": self.email,
            "full_name": self.full_name,
            "role": self.role.name if self.role else None,
            "district": self.district,
        }


class Area(db.Model):
    __tablename__ = "areas"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    name = db.Column(db.String(120), nullable=False)
    area_type = db.Column(db.String(32), nullable=False, default="village")  # village | health_centre
    district = db.Column(db.String(100), nullable=False, default="Sahyadri")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "area_type": self.area_type,
            "district": self.district,
        }


class AshaAssignment(db.Model):
    __tablename__ = "asha_assignments"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    area_id = db.Column(db.String(36), db.ForeignKey("areas.id"), unique=True, nullable=False)
    asha_user_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False)
    assigned_by_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=True)
    assigned_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)


class Report(db.Model):
    __tablename__ = "reports"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    reporter_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    area_id = db.Column(db.String(36), db.ForeignKey("areas.id"), nullable=False, index=True)
    assigned_to_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=True, index=True)
    category = db.Column(db.String(64), nullable=False)
    description = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(32), nullable=False, default="Submitted")
    escalation_target = db.Column(db.String(120), nullable=False, default="")
    action_taken = db.Column(db.Text, nullable=False, default="")
    keep_location = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)


class Attachment(db.Model):
    __tablename__ = "attachments"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    report_id = db.Column(db.String(36), db.ForeignKey("reports.id", ondelete="CASCADE"), nullable=False)
    media_type = db.Column(db.String(16), nullable=False)  # image | video
    mime_type = db.Column(db.String(64), nullable=False)
    stored_filename = db.Column(db.String(255), nullable=False)
    thumbnail_filename = db.Column(db.String(255), nullable=True)
    size_bytes = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)


class StatusHistory(db.Model):
    __tablename__ = "status_history"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    report_id = db.Column(db.String(36), db.ForeignKey("reports.id", ondelete="CASCADE"), nullable=False)
    changed_by_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False)
    old_status = db.Column(db.String(32), nullable=True)
    new_status = db.Column(db.String(32), nullable=False)
    note = db.Column(db.Text, nullable=False, default="")
    changed_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)


class Household(db.Model):
    __tablename__ = "households"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    area_id = db.Column(db.String(36), db.ForeignKey("areas.id"), nullable=True)
    household_code = db.Column(db.String(32), nullable=False)
    head_name = db.Column(db.String(160), nullable=False)
    contact = db.Column(db.String(32), nullable=False, default="")
    member_count = db.Column(db.Integer, nullable=False, default=1)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)


class Patient(db.Model):
    __tablename__ = "patients"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=False)
    full_name = db.Column(db.String(160), nullable=False)
    age = db.Column(db.Integer, nullable=False)
    gender = db.Column(db.String(32), nullable=False, default="")
    notes = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)


class Visit(db.Model):
    __tablename__ = "visits"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=False)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=True)
    visit_date = db.Column(db.Date, nullable=False)
    purpose = db.Column(db.String(160), nullable=False)
    observations = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)


class FollowUp(db.Model):
    __tablename__ = "followups"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=False)
    visit_id = db.Column(db.String(36), db.ForeignKey("visits.id"), nullable=True)
    due_date = db.Column(db.Date, nullable=False)
    reason = db.Column(db.String(300), nullable=False)
    status = db.Column(db.String(20), nullable=False, default="pending")
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)


class SyncLog(db.Model):
    __tablename__ = "sync_log"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    user_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    op_id = db.Column(db.String(36), nullable=False)
    entity = db.Column(db.String(64), nullable=False)
    record_id = db.Column(db.String(36), nullable=False)
    status = db.Column(db.String(32), nullable=False)
    synced_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)

    __table_args__ = (
        db.UniqueConstraint("user_id", "op_id", name="uq_sync_log_user_op"),
    )
