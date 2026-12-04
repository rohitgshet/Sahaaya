-- SAHAAYA Phase 1 Final Database Schema
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS households (
    id TEXT PRIMARY KEY,
    household_code TEXT NOT NULL UNIQUE,
    head_name TEXT NOT NULL CHECK(length(trim(head_name)) > 0),
    village TEXT NOT NULL CHECK(length(trim(village)) > 0),
    contact TEXT NOT NULL DEFAULT '',
    member_count INTEGER NOT NULL DEFAULT 1 CHECK(member_count >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS patients (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    full_name TEXT NOT NULL CHECK(length(trim(full_name)) > 0),
    age INTEGER NOT NULL CHECK(age >= 0 AND age <= 120),
    gender TEXT NOT NULL DEFAULT '' CHECK(gender IN ('', 'Female', 'Male', 'Other', 'Prefer not to say')),
    contact TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS visits (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    patient_id TEXT REFERENCES patients(id) ON DELETE RESTRICT,
    visit_date TEXT NOT NULL CHECK(length(visit_date) = 10),
    purpose TEXT NOT NULL CHECK(length(trim(purpose)) > 0),
    observations TEXT NOT NULL DEFAULT '',
    education_topics TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS follow_ups (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
    due_date TEXT NOT NULL CHECK(length(due_date) = 10),
    reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed')),
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    visit_id TEXT REFERENCES visits(id) ON DELETE SET NULL,
    referred_to TEXT NOT NULL CHECK(length(trim(referred_to)) > 0),
    reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
    referral_date TEXT NOT NULL CHECK(length(referral_date) = 10),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed', 'cancelled')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS education_activities (
    id TEXT PRIMARY KEY,
    household_id TEXT REFERENCES households(id) ON DELETE SET NULL,
    topic TEXT NOT NULL CHECK(length(trim(topic)) > 0),
    activity_date TEXT NOT NULL CHECK(length(activity_date) = 10),
    participants_count INTEGER NOT NULL DEFAULT 1 CHECK(participants_count >= 1),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS sync_log (
    id TEXT PRIMARY KEY,
    op_id TEXT NOT NULL UNIQUE,
    entity TEXT NOT NULL,
    record_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete')),
    synced_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'applied' CHECK(status IN ('applied', 'conflict', 'rejected')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_households_updated ON households(updated_at);
CREATE INDEX IF NOT EXISTS idx_patients_household ON patients(household_id);
CREATE INDEX IF NOT EXISTS idx_patients_updated ON patients(updated_at);
CREATE INDEX IF NOT EXISTS idx_visits_household ON visits(household_id);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id);
CREATE INDEX IF NOT EXISTS idx_visits_updated ON visits(updated_at);
CREATE INDEX IF NOT EXISTS idx_follow_ups_patient ON follow_ups(patient_id);
CREATE INDEX IF NOT EXISTS idx_follow_ups_due_date ON follow_ups(due_date);
CREATE INDEX IF NOT EXISTS idx_follow_ups_updated ON follow_ups(updated_at);
CREATE INDEX IF NOT EXISTS idx_referrals_patient ON referrals(patient_id);
CREATE INDEX IF NOT EXISTS idx_education_updated ON education_activities(updated_at);
