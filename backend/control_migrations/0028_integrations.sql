-- Integrations: API keys, connected apps, webhooks sent and received
-- (`docs/specs/integrations.md`, Control migration 0028).
--
-- Everything is in the control schema, so a shop's export never holds a key,
-- an address or a delivery. The shop key of every table is the managed
-- business id, or `legacy-public` for the original shop; that shop has no
-- `businesses` row, so these tables have no foreign key to it.
--
-- Our own keys, secrets, tokens and codes are kept as SHA-256 only. What must
-- be sent again or checked against a signature is sealed.

-- One application the owner let in: `key` is used with an API key, `client`
-- with a client ID and secret.
CREATE TABLE kawave_control.integration_apps (
    app_id TEXT PRIMARY KEY CONSTRAINT integration_apps_id_valid
        CHECK (app_id ~ '^kwv_app_[A-Za-z0-9]{20,40}$'),
    business_id TEXT NOT NULL,
    kind TEXT NOT NULL CONSTRAINT integration_apps_kind_valid CHECK (kind IN ('key', 'client')),
    name TEXT NOT NULL CONSTRAINT integration_apps_name_valid
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
    scopes TEXT[] NOT NULL CONSTRAINT integration_apps_scopes_valid
        CHECK (cardinality(scopes) BETWEEN 1 AND 20),
    -- Where a browser sign-in may return to; exact addresses.
    redirect_uris TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT integration_apps_redirects_valid
        CHECK (cardinality(redirect_uris) <= 10),
    expires_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    created_by_user_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX integration_apps_shop_idx
    ON kawave_control.integration_apps (business_id, created_at DESC);

-- An app's keys or secrets. Two may work at once while one replaces another.
CREATE TABLE kawave_control.integration_secrets (
    secret_hash TEXT PRIMARY KEY CONSTRAINT integration_secrets_hash_valid
        CHECK (secret_hash ~ '^[0-9a-f]{64}$'),
    app_id TEXT NOT NULL REFERENCES kawave_control.integration_apps (app_id) ON DELETE CASCADE,
    last4 TEXT NOT NULL CONSTRAINT integration_secrets_last4_valid CHECK (char_length(last4) = 4),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    ends_at TIMESTAMPTZ
);

CREATE INDEX integration_secrets_app_idx ON kawave_control.integration_secrets (app_id);

-- Access tokens, refresh tokens and one-time codes. `family_id` joins what
-- one permission gave, so a stolen copy ends all of it.
CREATE TABLE kawave_control.integration_tokens (
    token_hash TEXT PRIMARY KEY CONSTRAINT integration_tokens_hash_valid
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    kind TEXT NOT NULL CONSTRAINT integration_tokens_kind_valid
        CHECK (kind IN ('access', 'refresh', 'code')),
    app_id TEXT NOT NULL REFERENCES kawave_control.integration_apps (app_id) ON DELETE CASCADE,
    family_id TEXT NOT NULL,
    scopes TEXT[] NOT NULL,
    redirect_uri TEXT,
    code_challenge TEXT,
    resource TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE INDEX integration_tokens_family_idx ON kawave_control.integration_tokens (family_id);
CREATE INDEX integration_tokens_app_idx ON kawave_control.integration_tokens (app_id);
CREATE INDEX integration_tokens_expiry_idx ON kawave_control.integration_tokens (expires_at);

-- An answer kept for a repeated `Idempotency-Key`, 7 days.
CREATE TABLE kawave_control.integration_requests (
    app_id TEXT NOT NULL REFERENCES kawave_control.integration_apps (app_id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL CONSTRAINT integration_requests_key_valid
        CHECK (char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL,
    record_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (app_id, idempotency_key)
);

CREATE INDEX integration_requests_age_idx ON kawave_control.integration_requests (created_at);

-- Where a shop's events are sent.
CREATE TABLE kawave_control.webhook_endpoints (
    endpoint_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    -- Set when an app subscribed for itself through the API.
    app_id TEXT REFERENCES kawave_control.integration_apps (app_id) ON DELETE CASCADE,
    name TEXT NOT NULL CONSTRAINT webhook_endpoints_name_valid
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
    url TEXT NOT NULL CONSTRAINT webhook_endpoints_url_valid
        CHECK (char_length(url) BETWEEN 9 AND 2000),
    events TEXT[] NOT NULL CONSTRAINT webhook_endpoints_events_valid
        CHECK (cardinality(events) BETWEEN 1 AND 40),
    sealed_secret TEXT NOT NULL,
    -- The secret before this one, still signing until `previous_ends_at`.
    sealed_previous TEXT,
    previous_ends_at TIMESTAMPTZ,
    -- Fixed headers as one sealed JSON object, and their names to show.
    sealed_headers TEXT,
    header_names TEXT[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'on' CONSTRAINT webhook_endpoints_status_valid
        CHECK (status IN ('on', 'off', 'stopped')),
    -- Why Kawave stopped it: `gone` or `failing`.
    stopped_reason TEXT,
    -- The first failure since the last success.
    failing_since TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    created_by_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX webhook_endpoints_shop_idx ON kawave_control.webhook_endpoints (business_id);

-- What happened, written by the shop's own transaction (business migration
-- 0138) as ids only. `body` is written once, when the event is first sent.
CREATE TABLE kawave_control.integration_events (
    event_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    -- A quote's version.
    record_part TEXT,
    -- The app whose request caused it, so it can skip its own changes.
    app_id TEXT,
    -- Set for a test, which goes to one address only.
    endpoint_id TEXT,
    occurred_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    body TEXT,
    -- `new`, `ready` (its deliveries exist) or `dropped` (nothing to send).
    state TEXT NOT NULL DEFAULT 'new' CONSTRAINT integration_events_state_valid
        CHECK (state IN ('new', 'ready', 'dropped')),
    tries INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX integration_events_new_idx
    ON kawave_control.integration_events (business_id, created_at) WHERE state = 'new';
CREATE INDEX integration_events_age_idx ON kawave_control.integration_events (created_at);

CREATE TABLE kawave_control.webhook_deliveries (
    delivery_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL
        REFERENCES kawave_control.integration_events (event_id) ON DELETE CASCADE,
    endpoint_id TEXT NOT NULL
        REFERENCES kawave_control.webhook_endpoints (endpoint_id) ON DELETE CASCADE,
    business_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting' CONSTRAINT webhook_deliveries_status_valid
        CHECK (status IN ('waiting', 'sending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    leased_until TIMESTAMPTZ,
    leased_by TEXT,
    claim_version INTEGER NOT NULL DEFAULT 0,
    last_tried_at TIMESTAMPTZ,
    -- The receiver's status code, or why there was none.
    response_status INTEGER,
    problem TEXT,
    -- The start of the receiver's answer.
    response_text TEXT,
    duration_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (event_id, endpoint_id)
);

CREATE INDEX webhook_deliveries_due_idx
    ON kawave_control.webhook_deliveries (next_try_at) WHERE status IN ('waiting', 'sending');
CREATE INDEX webhook_deliveries_endpoint_idx
    ON kawave_control.webhook_deliveries (endpoint_id, created_at DESC);

-- A secret address one outside sender posts to.
CREATE TABLE kawave_control.incoming_hooks (
    hook_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    name TEXT NOT NULL CONSTRAINT incoming_hooks_name_valid
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
    address_hash TEXT NOT NULL UNIQUE CONSTRAINT incoming_hooks_address_valid
        CHECK (address_hash ~ '^[0-9a-f]{64}$'),
    address_last4 TEXT NOT NULL,
    check_kind TEXT NOT NULL CONSTRAINT incoming_hooks_check_valid
        CHECK (check_kind IN ('standard', 'stripe', 'signed_body', 'header', 'address')),
    -- The signature or key header, for `signed_body` and `header`.
    check_header TEXT,
    check_encoding TEXT CONSTRAINT incoming_hooks_encoding_valid
        CHECK (check_encoding IN ('hex', 'base64')),
    sealed_secret TEXT,
    status TEXT NOT NULL DEFAULT 'on' CONSTRAINT incoming_hooks_status_valid
        CHECK (status IN ('on', 'off')),
    last_received_at TIMESTAMPTZ,
    refused_count INTEGER NOT NULL DEFAULT 0,
    last_refused_at TIMESTAMPTZ,
    last_refused_for TEXT,
    created_by_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    -- Empty until the owner pastes it: most senders show their secret only
    -- once they know the address. Everything is refused meanwhile.
    CONSTRAINT incoming_hooks_secret_shape
        CHECK (check_kind <> 'address' OR sealed_secret IS NULL)
);

CREATE INDEX incoming_hooks_shop_idx ON kawave_control.incoming_hooks (business_id);

CREATE TABLE kawave_control.incoming_events (
    incoming_id TEXT PRIMARY KEY,
    hook_id TEXT NOT NULL REFERENCES kawave_control.incoming_hooks (hook_id) ON DELETE CASCADE,
    business_id TEXT NOT NULL,
    -- The sender's own id, or a hash of the bytes when it sends none.
    sender_event_id TEXT NOT NULL,
    event_type TEXT,
    content_type TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (hook_id, sender_event_id)
);

CREATE INDEX incoming_events_shop_idx
    ON kawave_control.incoming_events (business_id, received_at DESC, incoming_id DESC);
CREATE INDEX incoming_events_age_idx ON kawave_control.incoming_events (received_at);
