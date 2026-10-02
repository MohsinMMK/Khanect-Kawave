-- Lane A tenant-foundation control plane (base), corrected revision.
-- All control tables live in the dedicated `kawave_control` schema so the
-- sibling email lane (control migration 0002) shares one contract. The
-- control migration ledger (`control_schema_migrations`) is created inside
-- `kawave_control` by running the control migrator on a pool pinned to that
-- schema; business schemas never replay this file. Legacy public tables are
-- unchanged by this file.
--
-- Lane hooks for later email lifecycle / team lanes are structural only:
-- no signup, token-redemption, invitation or email-send behavior here.

CREATE SCHEMA IF NOT EXISTS kawave_control;

CREATE TABLE IF NOT EXISTS kawave_control.businesses (
    business_id TEXT PRIMARY KEY,
    schema_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    -- `ready` means SCHEMA-ready (schema created, business migrations and
    -- structural seeds applied). It does NOT mean account-ready: first-admin
    -- membership/actor finalization belongs to lanes C/D. Session lookup
    -- additionally requires an active membership row.
    status TEXT NOT NULL DEFAULT 'provisioning'
        CHECK (status IN ('provisioning', 'ready', 'suspended', 'failed')),
    provision_attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ready_at TIMESTAMPTZ,
    CHECK (schema_name ~ '^biz_[0-9a-f]{32}$'),
    CHECK (display_name = btrim(display_name) AND char_length(display_name) BETWEEN 1 AND 200)
);

-- Explicit legacy registration: the pre-tenancy public-schema business.
-- Exactly one row; managed business_ids are UUID strings, legacy id is fixed.
CREATE TABLE IF NOT EXISTS kawave_control.legacy_business (
    business_id TEXT PRIMARY KEY,
    schema_name TEXT NOT NULL DEFAULT 'public',
    registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (schema_name = 'public')
);

-- Canonical identities for future verified email/password authority.
-- Lane A populates rows only via helpers/tests; no public registration path.
CREATE TABLE IF NOT EXISTS kawave_control.identities (
    identity_id TEXT PRIMARY KEY,
    email_normalized TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    email_verified_at TIMESTAMPTZ,
    password_set_at TIMESTAMPTZ,
    credential_version INTEGER NOT NULL DEFAULT 1,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (email_normalized = lower(email_normalized)),
    CHECK (char_length(email_normalized) BETWEEN 3 AND 320),
    CHECK (credential_version >= 1)
);

-- Canonical membership authority. canonical_role is the source of truth;
-- the per-schema users row is a historical actor projection only.
-- Canonical 'admin' maps to the existing domain 'owner' alias in business
-- permission checks; 'accountant'/'cashier' map 1:1.
CREATE TABLE IF NOT EXISTS kawave_control.memberships (
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    canonical_role TEXT NOT NULL CHECK (canonical_role IN ('admin', 'accountant', 'cashier')),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'revoked')),
    membership_version INTEGER NOT NULL DEFAULT 1,
    actor_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, identity_id),
    CHECK (membership_version >= 1)
);
CREATE INDEX IF NOT EXISTS memberships_identity_idx
    ON kawave_control.memberships (identity_id);

-- Server-side managed session directory. Tokens are stored hashed only.
-- credential_version / membership_version bind the session to the identity
-- and membership rows that authorized it; lookup rechecks them plus the
-- local per-schema actor projection.
CREATE TABLE IF NOT EXISTS kawave_control.sessions (
    session_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    csrf_token TEXT NOT NULL,
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    actor_user_id TEXT NOT NULL,
    credential_version INTEGER NOT NULL,
    membership_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_identity_idx
    ON kawave_control.sessions (identity_id);
CREATE INDEX IF NOT EXISTS sessions_business_idx
    ON kawave_control.sessions (business_id);
CREATE INDEX IF NOT EXISTS sessions_expires_idx
    ON kawave_control.sessions (expires_at);

-- Durable provisioning ledger: one row per business, idempotent retries.
-- state transitions: provisioning -> ready | failed -> provisioning (retry).
CREATE TABLE IF NOT EXISTS kawave_control.provisions (
    business_id TEXT PRIMARY KEY REFERENCES kawave_control.businesses (business_id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'provisioning'
        CHECK (state IN ('provisioning', 'ready', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_owner TEXT NOT NULL DEFAULT '',
    lease_until TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_error TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
