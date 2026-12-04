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


class SeqCounter(db.Model):
    """Monotonic server sequence table (portable across SQLite & PostgreSQL)."""

    __tablename__ = "seq_counter"

    id = db.Column(db.Integer, primary_key=True)
    current_val = db.Column(db.BigInteger, nullable=False, default=0)


def next_server_seq() -> int:
    """Increment and return the next monotonic server_seq inside the current transaction."""
    row = db.session.get(SeqCounter, 1)
    if not row:
        row = SeqCounter(id=1, current_val=0)
        db.session.add(row)
        db.session.flush()
    row.current_val = (row.current_val or 0) + 1
    db.session.flush()
    return int(row.current_val)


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
    area_type = db.Column(db.String(32), nullable=False, default="village")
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


class Authority(db.Model):
    """Global read-only escalation authorities loaded from backend/config/authorities.json."""

    __tablename__ = "authorities"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    name = db.Column(db.String(160), nullable=False)
    level = db.Column(db.Integer, nullable=False)
    email = db.Column(db.String(254), nullable=False)
    active = db.Column(db.Boolean, nullable=False, default=True)
    notes = db.Column(db.Text, nullable=False, default="")

    __table_args__ = (
        db.CheckConstraint("level >= 1 AND level <= 4", name="ck_authority_level"),
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "level": self.level,
            "email": self.email,
            "active": self.active,
            "notes": self.notes,
        }


class Household(db.Model):
    __tablename__ = "households"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    area_id = db.Column(db.String(36), db.ForeignKey("areas.id"), nullable=True)
    household_code = db.Column(db.String(32), nullable=False)
    head_name = db.Column(db.String(160), nullable=False)
    village = db.Column(db.String(160), nullable=False, default="")
    contact = db.Column(db.String(32), nullable=False, default="")
    member_count = db.Column(db.Integer, nullable=False, default=1)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_households_owner_seq", "owner_id", "server_seq"),
    )


class Patient(db.Model):
    __tablename__ = "patients"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=False)
    full_name = db.Column(db.String(160), nullable=False)
    age = db.Column(db.Integer, nullable=False)
    gender = db.Column(db.String(32), nullable=False, default="")
    contact = db.Column(db.String(32), nullable=False, default="")
    notes = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_patients_owner_seq", "owner_id", "server_seq"),
    )


class Visit(db.Model):
    __tablename__ = "visits"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=False)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=True)
    visit_date = db.Column(db.Date, nullable=False)
    purpose = db.Column(db.String(160), nullable=False)
    observations = db.Column(db.Text, nullable=False, default="")
    education_topics = db.Column(db.JSON, nullable=False, default=list)
    notes = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_visits_owner_seq", "owner_id", "server_seq"),
    )


class FollowUp(db.Model):
    __tablename__ = "follow_ups"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=False)
    visit_id = db.Column(db.String(36), db.ForeignKey("visits.id"), nullable=True)
    due_date = db.Column(db.Date, nullable=False)
    reason = db.Column(db.String(300), nullable=False)
    status = db.Column(db.String(20), nullable=False, default="pending")
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_follow_ups_owner_seq", "owner_id", "server_seq"),
    )


class Referral(db.Model):
    __tablename__ = "referrals"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=False)
    visit_id = db.Column(db.String(36), db.ForeignKey("visits.id"), nullable=True)
    referred_to = db.Column(db.String(200), nullable=False)
    reason = db.Column(db.String(300), nullable=False)
    referral_date = db.Column(db.Date, nullable=False)
    status = db.Column(db.String(20), nullable=False, default="Pending")
    notes = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.CheckConstraint(
            "status IN ('Pending', 'Accepted', 'Completed', 'Cancelled')",
            name="ck_referral_status",
        ),
        db.Index("ix_referrals_owner_seq", "owner_id", "server_seq"),
    )


class ReferralEvent(db.Model):
    __tablename__ = "referral_events"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    referral_id = db.Column(
        db.String(36), db.ForeignKey("referrals.id", ondelete="CASCADE"), nullable=False
    )
    from_status = db.Column(db.String(20), nullable=True)
    to_status = db.Column(db.String(20), nullable=False)
    note = db.Column(db.String(500), nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_referral_events_owner_seq", "owner_id", "server_seq"),
    )


class EducationActivity(db.Model):
    __tablename__ = "education_activities"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=True)
    visit_id = db.Column(db.String(36), db.ForeignKey("visits.id"), nullable=True)
    topic = db.Column(db.String(120), nullable=False)
    activity_date = db.Column(db.Date, nullable=False)
    participants_count = db.Column(db.Integer, nullable=False, default=1)
    notes = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.Index("ix_education_owner_seq", "owner_id", "server_seq"),
    )


class Issue(db.Model):
    __tablename__ = "issues"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    reference_no = db.Column(db.String(32), nullable=False)
    patient_id = db.Column(db.String(36), db.ForeignKey("patients.id"), nullable=True)
    household_id = db.Column(db.String(36), db.ForeignKey("households.id"), nullable=True)
    category = db.Column(db.String(64), nullable=False)
    device_type = db.Column(db.String(40), nullable=True)
    problem = db.Column(db.String(120), nullable=False, default="")
    title = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text, nullable=False, default="")
    priority = db.Column(db.String(16), nullable=False, default="normal")
    status = db.Column(db.String(24), nullable=False, default="draft")
    escalation_level = db.Column(db.Integer, nullable=False, default=1)
    authority_id = db.Column(db.String(36), db.ForeignKey("authorities.id"), nullable=True)
    letter_text = db.Column(db.Text, nullable=False, default="")
    consent_to_share = db.Column(db.Boolean, nullable=False, default=False)
    consent_by = db.Column(db.String(20), nullable=True)
    consent_at = db.Column(db.DateTime(timezone=True), nullable=True)
    review_date = db.Column(db.Date, nullable=True)
    submitted_at = db.Column(db.DateTime(timezone=True), nullable=True)
    resolved_at = db.Column(db.DateTime(timezone=True), nullable=True)
    resolution_note = db.Column(db.Text, nullable=False, default="")
    patient_confirmed_resolved = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.CheckConstraint(
            "patient_id IS NOT NULL OR household_id IS NOT NULL",
            name="ck_issue_patient_or_household",
        ),
        db.CheckConstraint(
            "category IN ('assistive_device_damaged_or_lost', 'assistive_device_not_delivered', 'supply_or_service_problem', 'facility_or_access_problem', 'entitlement_or_document_problem', 'other')",
            name="ck_issue_category",
        ),
        db.CheckConstraint(
            "device_type IS NULL OR device_type IN ('hearing_aid', 'wheelchair', 'spectacles', 'walking_aid', 'other_device')",
            name="ck_issue_device_type",
        ),
        db.CheckConstraint("priority IN ('normal', 'high')", name="ck_issue_priority"),
        db.CheckConstraint(
            "status IN ('draft', 'submitted', 'acknowledged', 'in_progress', 'resolved', 'rejected', 'withdrawn')",
            name="ck_issue_status",
        ),
        db.CheckConstraint(
            "escalation_level >= 1 AND escalation_level <= 4",
            name="ck_issue_escalation_level",
        ),
        db.CheckConstraint(
            "consent_by IS NULL OR consent_by IN ('patient', 'guardian')",
            name="ck_issue_consent_by",
        ),
        db.Index("ix_issues_owner_seq", "owner_id", "server_seq"),
    )


class IssueEvent(db.Model):
    __tablename__ = "issue_events"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    issue_id = db.Column(
        db.String(36), db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False
    )
    type = db.Column(db.String(32), nullable=False)
    from_status = db.Column(db.String(24), nullable=True)
    to_status = db.Column(db.String(24), nullable=True)
    note = db.Column(db.Text, nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.CheckConstraint(
            "type IN ('created', 'submitted', 'escalated', 'status_changed', 'authority_response', 'note', 'photo_added', 'resolved', 'reopened')",
            name="ck_issue_event_type",
        ),
        db.Index("ix_issue_events_owner_seq", "owner_id", "server_seq"),
    )


class Attachment(db.Model):
    __tablename__ = "attachments"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    issue_id = db.Column(
        db.String(36), db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False
    )
    kind = db.Column(db.String(20), nullable=False)  # evidence | resolution
    mime = db.Column(db.String(32), nullable=False, default="image/jpeg")
    size_bytes = db.Column(db.Integer, nullable=False)
    sha256 = db.Column(db.String(64), nullable=False)
    width = db.Column(db.Integer, nullable=False)
    height = db.Column(db.Integer, nullable=False)
    caption = db.Column(db.String(200), nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    deleted = db.Column(db.Boolean, nullable=False, default=False)

    __table_args__ = (
        db.CheckConstraint("kind IN ('evidence', 'resolution')", name="ck_attachment_kind"),
        db.CheckConstraint("mime = 'image/jpeg'", name="ck_attachment_mime"),
        db.Index("ix_attachments_owner_seq", "owner_id", "server_seq"),
    )


class AttachmentBlob(db.Model):
    """Binary JPEG storage (never included in /api/changes; production should use encrypted object storage)."""

    __tablename__ = "attachment_blobs"

    id = db.Column(
        db.String(36),
        db.ForeignKey("attachments.id", ondelete="CASCADE"),
        primary_key=True,
    )
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    data = db.Column(db.LargeBinary, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)


class DispatchLog(db.Model):
    """Server-written dispatch log, read-only to clients via /api/changes as 'dispatches'."""

    __tablename__ = "dispatch_log"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    owner_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    server_seq = db.Column(db.BigInteger, nullable=False, default=next_server_seq)
    issue_id = db.Column(
        db.String(36), db.ForeignKey("issues.id", ondelete="CASCADE"), nullable=False
    )
    authority_id = db.Column(db.String(36), db.ForeignKey("authorities.id"), nullable=False)
    op_id = db.Column(db.String(36), unique=True, nullable=False)
    kind = db.Column(db.String(20), nullable=False)  # initial | escalation | reminder
    state = db.Column(db.String(20), nullable=False)  # sending | sent | failed
    error_code = db.Column(db.String(64), nullable=False, default="")
    message_id = db.Column(db.String(160), nullable=False, default="")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)

    __table_args__ = (
        db.CheckConstraint("kind IN ('initial', 'escalation', 'reminder')", name="ck_dispatch_kind"),
        db.CheckConstraint("state IN ('sending', 'sent', 'failed')", name="ck_dispatch_state"),
        db.Index("ix_dispatch_log_owner_seq", "owner_id", "server_seq"),
    )


class SyncLog(db.Model):
    __tablename__ = "sync_log"

    id = db.Column(db.String(36), primary_key=True, default=new_uuid)
    user_id = db.Column(db.String(36), db.ForeignKey("users.id"), nullable=False, index=True)
    op_id = db.Column(db.String(36), nullable=False)
    entity = db.Column(db.String(64), nullable=False)
    record_id = db.Column(db.String(36), nullable=False)
    status = db.Column(db.String(32), nullable=False)
    reason = db.Column(db.String(120), nullable=False, default="")
    synced_at = db.Column(db.DateTime(timezone=True), nullable=False, default=utc_now)

    __table_args__ = (
        db.UniqueConstraint("user_id", "op_id", name="uq_sync_log_user_op"),
    )
