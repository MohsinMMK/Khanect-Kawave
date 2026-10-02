-- C2 verified lifecycle: signup intents, single-use capabilities, request cooldowns.
--
-- Signup creates a pending identity row (0001 table) plus a pending intent
-- here; NEVER a business schema or session. Capabilities are 256-bit random
-- tokens stored hash-only (SHA-256 hex, like sessions). Purposes `setup`
-- and `reset` are C2; `invite` is reserved for lane D (no C2 issuance).
-- `notice` rows are informational (no token). No column holds raw
-- capabilities, passwords, keys, or hashes of passwords.

CREATE TABLE IF NOT EXISTS kawave_control.signup_intents (
    intent_id TEXT PRIMARY KEY,
    email_normalized TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    business_name TEXT NOT NULL,
    business_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'ready', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    approved_at TIMESTAMPTZ,
    ready_at TIMESTAMPTZ,
    CHECK (email_normalized = lower(email_normalized)),
    CHECK (char_length(email_normalized) BETWEEN 3 AND 320),
    CHECK (char_length(business_name) BETWEEN 1 AND 200),
    CHECK (business_name = btrim(business_name))
);
CREATE INDEX IF NOT EXISTS signup_intents_email_idx
    ON kawave_control.signup_intents (email_normalized);
-- At most one pending intent per email: repeated signups converge instead
-- of duplicating future businesses/admins.
CREATE UNIQUE INDEX IF NOT EXISTS signup_intents_one_pending_per_email
    ON kawave_control.signup_intents (email_normalized)
    WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS kawave_control.lifecycle_caps (
    cap_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    purpose TEXT NOT NULL
        CHECK (purpose IN ('setup', 'reset', 'invite')),
    email_normalized TEXT NOT NULL,
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    intent_id TEXT REFERENCES kawave_control.signup_intents (intent_id),
    business_id TEXT NOT NULL DEFAULT '',
    credential_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    CHECK (credential_version >= 1)
);
CREATE INDEX IF NOT EXISTS lifecycle_caps_identity_idx
    ON kawave_control.lifecycle_caps (identity_id);
CREATE INDEX IF NOT EXISTS lifecycle_caps_expires_idx
    ON kawave_control.lifecycle_caps (expires_at)
    WHERE consumed_at IS NULL AND revoked_at IS NULL;

-- Per-email/per-IP request cooldowns for pre-auth lifecycle writes
-- (signup, resend, forgot). Generic responses regardless; never an oracle.
CREATE TABLE IF NOT EXISTS kawave_control.request_cooldowns (
    cooldown_key TEXT PRIMARY KEY,
    not_before TIMESTAMPTZ NOT NULL
);
