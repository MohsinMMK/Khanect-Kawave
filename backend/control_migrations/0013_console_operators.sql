-- Console accounts (owner decision, 24 Oct 2026; docs/specs/platform.md,
-- Approved Console contract, CON-1).
--
-- Console operators are kept apart from shop identities: no membership, no
-- shop session, no business context. One email may be both, unlinked. There
-- is no browser sign-up; `khanect-console create` makes a pending operator
-- and the API mails the setup link.

CREATE TABLE kawave_control.console_operators (
    operator_id TEXT PRIMARY KEY,
    email_normalized TEXT NOT NULL CONSTRAINT console_operators_email_valid
        CHECK (char_length(email_normalized) BETWEEN 3 AND 254
               AND email_normalized !~ '[[:cntrl:][:space:]]'
               AND position('@' IN email_normalized) > 1),
    display_name TEXT NOT NULL CONSTRAINT console_operators_name_valid
        CHECK (char_length(display_name) BETWEEN 1 AND 120
               AND display_name = btrim(display_name)
               AND display_name !~ '[[:cntrl:]]'),
    -- Until CON-8 every operator is a super admin.
    role TEXT NOT NULL DEFAULT 'super_admin' CONSTRAINT console_operators_role_valid
        CHECK (role IN ('super_admin', 'support', 'viewer')),
    -- pending: password or authenticator not set yet; active: both set.
    status TEXT NOT NULL DEFAULT 'pending' CONSTRAINT console_operators_status_valid
        CHECK (status IN ('pending', 'active', 'disabled')),
    password_hash TEXT,
    password_set_at TIMESTAMPTZ,
    -- Bumped by a password or authenticator change, disabling and a reset;
    -- a session minted at an older version is dead.
    credential_version INTEGER NOT NULL DEFAULT 1 CONSTRAINT console_operators_version_valid
        CHECK (credential_version >= 1),
    locale TEXT NOT NULL DEFAULT 'en' CONSTRAINT console_operators_locale_valid
        CHECK (locale IN ('en', 'ar')),
    -- The IANA zone Console times show in; checked by the API.
    time_zone TEXT NOT NULL DEFAULT 'Asia/Qatar' CONSTRAINT console_operators_zone_valid
        CHECK (char_length(time_zone) BETWEEN 1 AND 64 AND time_zone !~ '[[:cntrl:][:space:]]'),
    theme TEXT NOT NULL DEFAULT 'system' CONSTRAINT console_operators_theme_valid
        CHECK (theme IN ('system', 'light', 'dark')),
    -- Set when a setup link should be mailed; the API's lifecycle worker
    -- mints the link, queues the email and clears it. The command never
    -- sees a token or the mail key.
    setup_mail_due_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 'command' or the creating operator's id.
    created_by TEXT NOT NULL CONSTRAINT console_operators_created_by_valid
        CHECK (char_length(created_by) BETWEEN 1 AND 64),
    disabled_at TIMESTAMPTZ,
    last_sign_in_at TIMESTAMPTZ,
    CONSTRAINT console_operators_password_shape
        CHECK ((password_hash IS NULL) = (password_set_at IS NULL)),
    CONSTRAINT console_operators_active_has_password
        CHECK (status <> 'active' OR password_hash IS NOT NULL),
    CONSTRAINT console_operators_disabled_shape
        CHECK ((status = 'disabled') = (disabled_at IS NOT NULL))
);

CREATE UNIQUE INDEX console_operators_email_key
    ON kawave_control.console_operators (email_normalized);

CREATE INDEX console_operators_setup_mail_due_idx
    ON kawave_control.console_operators (setup_mail_due_at)
    WHERE setup_mail_due_at IS NOT NULL;

-- One authenticator per operator (RFC 6238, 30 s, 6 digits, SHA-1, as for
-- shop identities). The secret is sealed with AES-256-GCM under
-- KHANECT_CONSOLE_TOTP_KEY; the database never holds it in the clear.
-- enabled_at is set once a code proves the app has it. A replacement waits
-- in pending_sealed_secret until a code from the new app confirms it.
CREATE TABLE kawave_control.console_operator_two_factor (
    operator_id TEXT PRIMARY KEY
        REFERENCES kawave_control.console_operators (operator_id) ON DELETE CASCADE,
    sealed_secret TEXT NOT NULL CONSTRAINT console_two_factor_secret_valid
        CHECK (char_length(sealed_secret) BETWEEN 40 AND 200),
    enabled_at TIMESTAMPTZ,
    last_step BIGINT,
    recovery_hashes TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT console_two_factor_recovery_valid
        CHECK (cardinality(recovery_hashes) <= 10),
    failed_attempts INTEGER NOT NULL DEFAULT 0 CONSTRAINT console_two_factor_failed_valid
        CHECK (failed_attempts BETWEEN 0 AND 5),
    locked_until TIMESTAMPTZ,
    pending_sealed_secret TEXT CONSTRAINT console_two_factor_pending_valid
        CHECK (pending_sealed_secret IS NULL
               OR char_length(pending_sealed_secret) BETWEEN 40 AND 200),
    pending_created_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT console_two_factor_pending_shape
        CHECK ((pending_sealed_secret IS NULL) = (pending_created_at IS NULL))
);

-- An operator's own picture, shrunk by the browser first, kept apart from
-- the operator row so lists never load it (like user_avatars).
CREATE TABLE kawave_control.console_operator_photos (
    operator_id TEXT PRIMARY KEY
        REFERENCES kawave_control.console_operators (operator_id) ON DELETE CASCADE,
    bytes BYTEA NOT NULL CONSTRAINT console_operator_photos_size_valid
        CHECK (octet_length(bytes) BETWEEN 1 AND 131072),
    mime TEXT NOT NULL CONSTRAINT console_operator_photos_mime_valid
        CHECK (mime IN ('image/png', 'image/webp', 'image/jpeg')),
    sha256 TEXT NOT NULL CONSTRAINT console_operator_photos_sha256_valid
        CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Console sessions, never accepted by shop routes. At most 12 hours; idle
-- after 30 minutes with no request (last_seen_at). stepped_up_at is the
-- last authenticator or recovery code entered on this session.
CREATE TABLE kawave_control.console_sessions (
    session_id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL CONSTRAINT console_sessions_token_valid
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    csrf_token TEXT NOT NULL CONSTRAINT console_sessions_csrf_valid
        CHECK (char_length(csrf_token) BETWEEN 32 AND 128),
    operator_id TEXT NOT NULL
        REFERENCES kawave_control.console_operators (operator_id) ON DELETE CASCADE,
    credential_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    stepped_up_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    revoked_reason TEXT CONSTRAINT console_sessions_reason_valid
        CHECK (revoked_reason IS NULL OR revoked_reason IN
               ('signed_out', 'signed_out_by_operator', 'credential_changed', 'disabled', 'idle')),
    device_name TEXT CONSTRAINT console_sessions_device_valid
        CHECK (device_name IS NULL OR (char_length(device_name) BETWEEN 1 AND 512
               AND device_name !~ '[[:cntrl:]]')),
    client_ip INET,
    CONSTRAINT console_sessions_revoked_shape
        CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);

CREATE UNIQUE INDEX console_sessions_token_key
    ON kawave_control.console_sessions (token_hash);
CREATE INDEX console_sessions_operator_idx
    ON kawave_control.console_sessions (operator_id, created_at DESC);

-- Single-use links mailed to an operator: setting up the account (or again
-- after an authenticator reset), a password reset, or confirming a new
-- email from its inbox. Only the token hash is stored.
CREATE TABLE kawave_control.console_setup_links (
    link_id TEXT PRIMARY KEY,
    operator_id TEXT NOT NULL
        REFERENCES kawave_control.console_operators (operator_id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CONSTRAINT console_setup_links_purpose_valid
        CHECK (purpose IN ('setup', 'reset', 'email_change')),
    token_hash TEXT NOT NULL CONSTRAINT console_setup_links_token_valid
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    new_email TEXT CONSTRAINT console_setup_links_email_valid
        CHECK (new_email IS NULL OR (char_length(new_email) BETWEEN 3 AND 254
               AND new_email !~ '[[:cntrl:][:space:]]')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    -- A newer link of the same purpose ended this one.
    replaced_at TIMESTAMPTZ,
    CONSTRAINT console_setup_links_email_shape
        CHECK ((purpose = 'email_change') = (new_email IS NOT NULL))
);

CREATE UNIQUE INDEX console_setup_links_token_key
    ON kawave_control.console_setup_links (token_hash);
CREATE INDEX console_setup_links_open_idx
    ON kawave_control.console_setup_links (operator_id, purpose)
    WHERE used_at IS NULL AND replaced_at IS NULL;

-- Everything the Console and its command do, append-only. before/after are
-- safe summaries: never secrets, hashes, tokens or links. response is the
-- stored outcome an idempotent replay returns.
CREATE TABLE kawave_control.console_audit (
    audit_id TEXT PRIMARY KEY,
    actor_kind TEXT NOT NULL CONSTRAINT console_audit_actor_kind_valid
        CHECK (actor_kind IN ('operator', 'command', 'system')),
    actor_id TEXT CONSTRAINT console_audit_actor_id_valid
        CHECK (actor_id IS NULL OR char_length(actor_id) BETWEEN 1 AND 64),
    action TEXT NOT NULL CONSTRAINT console_audit_action_valid
        CHECK (action ~ '^[a-z][a-z_.]{1,63}$'),
    target_kind TEXT CONSTRAINT console_audit_target_kind_valid
        CHECK (target_kind IS NULL OR target_kind ~ '^[a-z][a-z_]{1,31}$'),
    target_id TEXT CONSTRAINT console_audit_target_id_valid
        CHECK (target_id IS NULL OR char_length(target_id) BETWEEN 1 AND 64),
    business_id TEXT,
    reason TEXT CONSTRAINT console_audit_reason_valid
        CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
    before JSONB,
    after JSONB,
    response JSONB,
    session_id TEXT,
    device_name TEXT CONSTRAINT console_audit_device_valid
        CHECK (device_name IS NULL OR char_length(device_name) BETWEEN 1 AND 512),
    client_ip INET,
    idempotency_key TEXT CONSTRAINT console_audit_idempotency_valid
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 128),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT console_audit_operator_has_id
        CHECK (actor_kind <> 'operator' OR actor_id IS NOT NULL)
);

-- One change per operator and idempotency key; a repeat returns `response`.
CREATE UNIQUE INDEX console_audit_idempotency_key
    ON kawave_control.console_audit (actor_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX console_audit_actor_idx
    ON kawave_control.console_audit (actor_id, occurred_at DESC);
CREATE INDEX console_audit_business_idx
    ON kawave_control.console_audit (business_id, occurred_at DESC)
    WHERE business_id IS NOT NULL;

CREATE FUNCTION kawave_control.console_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'console_audit is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER console_audit_no_update_delete
    BEFORE UPDATE OR DELETE ON kawave_control.console_audit
    FOR EACH ROW EXECUTE FUNCTION kawave_control.console_audit_append_only();
CREATE TRIGGER console_audit_no_truncate
    BEFORE TRUNCATE ON kawave_control.console_audit
    FOR EACH STATEMENT EXECUTE FUNCTION kawave_control.console_audit_append_only();

-- Approving from the Console is recorded as its own route.
ALTER TABLE kawave_control.businesses
    DROP CONSTRAINT businesses_access_approved_via_check,
    ADD CONSTRAINT businesses_access_approved_via_check
        CHECK (access_approved_via IS NULL
               OR access_approved_via IN ('code', 'link', 'command', 'console'));
