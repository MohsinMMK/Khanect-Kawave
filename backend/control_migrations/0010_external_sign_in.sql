-- External sign-in (Google first; the provider column stays generic).
--
-- identity_links binds one provider subject (`sub`) to one identity. The
-- subject is the only lookup key; the email is kept for audit and display
-- and never used to find a link. A linked identity is credential-ready
-- without a password (see `auth::credentials::CREDENTIAL_READY`).
--
-- oidc_flows holds one browser round trip to the provider. Only hashes of
-- the state and the browser-binding cookie are stored; the PKCE verifier is
-- derived from both raw values at callback time and never stored. The nonce
-- is public (it travels in the authorization URL). `confirm` flows become a
-- single-use step-up proof bound to one session once verified.

CREATE TABLE kawave_control.identity_links (
    provider TEXT NOT NULL CHECK (provider IN ('google')),
    subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    email_at_link TEXT NOT NULL CHECK (email_at_link = lower(email_at_link)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_used_at TIMESTAMPTZ,
    PRIMARY KEY (provider, subject),
    UNIQUE (identity_id, provider)
);

CREATE TABLE kawave_control.oidc_flows (
    flow_id TEXT PRIMARY KEY,
    state_hash TEXT NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
    binding_hash TEXT NOT NULL CHECK (binding_hash ~ '^[0-9a-f]{64}$'),
    provider TEXT NOT NULL CHECK (provider IN ('google')),
    purpose TEXT NOT NULL
        CHECK (purpose IN ('sign_in', 'sign_up', 'invite', 'link', 'confirm')),
    nonce TEXT NOT NULL CHECK (char_length(nonce) BETWEEN 16 AND 128),
    business_name TEXT CHECK (business_name IS NULL OR char_length(business_name) BETWEEN 1 AND 200),
    invitation_token_hash TEXT CHECK (invitation_token_hash IS NULL OR invitation_token_hash ~ '^[0-9a-f]{64}$'),
    session_id TEXT,
    identity_id TEXT REFERENCES kawave_control.identities (identity_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    verified_at TIMESTAMPTZ,
    subject TEXT,
    used_at TIMESTAMPTZ,
    CHECK (purpose <> 'sign_up' OR business_name IS NOT NULL),
    CHECK (purpose <> 'invite' OR invitation_token_hash IS NOT NULL),
    CHECK (purpose NOT IN ('link', 'confirm') OR (session_id IS NOT NULL AND identity_id IS NOT NULL)),
    CHECK (verified_at IS NULL OR (consumed_at IS NOT NULL AND subject IS NOT NULL)),
    CHECK (used_at IS NULL OR verified_at IS NOT NULL)
);
CREATE INDEX oidc_flows_expires_idx ON kawave_control.oidc_flows (expires_at);
-- The first-password step looks up this session's unspent sign-in flow.
CREATE INDEX oidc_flows_session_idx ON kawave_control.oidc_flows (identity_id, session_id)
    WHERE used_at IS NULL;
