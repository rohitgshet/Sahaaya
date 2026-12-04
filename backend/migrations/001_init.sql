-- SAHAAYA Phase 2 Initial PostgreSQL Schema

CREATE SEQUENCE IF NOT EXISTS server_seq_counter;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS otp_codes (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    invalidated BOOLEAN NOT NULL DEFAULT FALSE,
    request_ip TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otp_codes_email_created ON otp_codes(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_codes_ip_created ON otp_codes(request_ip, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS households (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    household_code TEXT NOT NULL CHECK (length(trim(household_code)) > 0),
    head_name TEXT NOT NULL CHECK (length(trim(head_name)) > 0),
    village TEXT NOT NULL CHECK (length(trim(village)) > 0),
    contact TEXT NOT NULL DEFAULT '',
    member_count INTEGER NOT NULL DEFAULT 1 CHECK (member_count >= 1 AND member_count <= 50),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (owner_id, household_code)
);

CREATE INDEX IF NOT EXISTS idx_households_owner_seq ON households(owner_id, server_seq);

CREATE TABLE IF NOT EXISTS patients (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    full_name TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
    age INTEGER NOT NULL CHECK (age >= 0 AND age <= 120),
    gender TEXT NOT NULL DEFAULT '' CHECK (gender IN ('', 'Female', 'Male', 'Other', 'Prefer not to say')),
    contact TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_patients_owner_seq ON patients(owner_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_patients_household ON patients(household_id);

CREATE TABLE IF NOT EXISTS visits (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE RESTRICT,
    patient_id UUID REFERENCES patients(id) ON DELETE RESTRICT,
    visit_date DATE NOT NULL,
    purpose TEXT NOT NULL CHECK (length(trim(purpose)) > 0),
    observations TEXT NOT NULL DEFAULT '',
    education_topics JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_visits_owner_seq ON visits(owner_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_visits_household ON visits(household_id);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id);

CREATE TABLE IF NOT EXISTS follow_ups (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    visit_id UUID REFERENCES visits(id) ON DELETE SET NULL,
    due_date DATE NOT NULL,
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_owner_seq ON follow_ups(owner_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_follow_ups_patient ON follow_ups(patient_id);

CREATE TABLE IF NOT EXISTS referrals (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    visit_id UUID REFERENCES visits(id) ON DELETE SET NULL,
    referred_to TEXT NOT NULL CHECK (length(trim(referred_to)) > 0),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    referral_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_referrals_owner_seq ON referrals(owner_id, server_seq);
CREATE INDEX IF NOT EXISTS idx_referrals_patient ON referrals(patient_id);

CREATE TABLE IF NOT EXISTS education_activities (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    server_seq BIGINT NOT NULL DEFAULT nextval('server_seq_counter'),
    household_id UUID REFERENCES households(id) ON DELETE SET NULL,
    topic TEXT NOT NULL CHECK (length(trim(topic)) > 0),
    activity_date DATE NOT NULL,
    participants_count INTEGER NOT NULL DEFAULT 1 CHECK (participants_count >= 1),
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_education_owner_seq ON education_activities(owner_id, server_seq);

CREATE TABLE IF NOT EXISTS sync_log (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    op_id UUID NOT NULL,
    entity TEXT NOT NULL,
    record_id UUID NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
    status TEXT NOT NULL CHECK (status IN ('applied', 'skipped', 'rejected')),
    reason TEXT NOT NULL DEFAULT '',
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_id, op_id)
);
