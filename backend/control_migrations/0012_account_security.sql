-- Settings redesign (owner decision, 20 Oct 2026): device names on
-- sign-ins and two-factor sign-in for managed identities.

-- The browser a sign-in came from, recorded on its first signed-in request
-- so Settings › Security can name the device. Never used for authorization.
ALTER TABLE kawave_control.sessions
    ADD COLUMN user_agent TEXT CONSTRAINT sessions_user_agent_valid
        CHECK (user_agent IS NULL OR (char_length(user_agent) BETWEEN 1 AND 512
               AND user_agent !~ '[[:cntrl:]]'));

-- Time-based one-time codes (RFC 6238, 30 s, 6 digits, SHA-1). The base32
-- secret exists from setup; enabled_at is set once a code proves the app
-- has it. last_step blocks code reuse. Recovery codes are SHA-256 hashes,
-- removed when used.
CREATE TABLE kawave_control.identity_two_factor (
    identity_id TEXT PRIMARY KEY
        REFERENCES kawave_control.identities (identity_id) ON DELETE CASCADE,
    secret TEXT NOT NULL CONSTRAINT identity_two_factor_secret_valid
        CHECK (secret ~ '^[A-Z2-7]{32}$'),
    enabled_at TIMESTAMPTZ,
    last_step BIGINT,
    recovery_hashes TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT identity_two_factor_recovery_valid
        CHECK (cardinality(recovery_hashes) <= 10),
    -- Wrong codes since the last good one; five lock the factor for a while.
    failed_attempts INTEGER NOT NULL DEFAULT 0 CONSTRAINT identity_two_factor_failed_valid
        CHECK (failed_attempts BETWEEN 0 AND 5),
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
