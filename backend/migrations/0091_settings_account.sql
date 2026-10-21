-- Settings redesign (owner decision, 20 Oct 2026). Account and shop facts
-- the Settings pages show and edit; nothing financial reads any of them.

-- The browser a single-shop sign-in came from, recorded on its first signed-in
-- request so Settings › Security can name the device. Bounded and free of
-- control characters; never used for authorization.
ALTER TABLE sessions
    ADD COLUMN user_agent TEXT CONSTRAINT sessions_user_agent_valid
        CHECK (user_agent IS NULL OR (char_length(user_agent) BETWEEN 1 AND 512
               AND user_agent !~ '[[:cntrl:]]'));

-- Shop website, commercial registration and tax number for Settings › Shop.
-- Kept on the settings row only: issued documents keep their frozen issuer.
ALTER TABLE shop_settings
    ADD COLUMN business_website TEXT CONSTRAINT shop_settings_business_website_valid
        CHECK (business_website IS NULL OR char_length(business_website) BETWEEN 4 AND 253),
    ADD COLUMN commercial_registration TEXT CONSTRAINT shop_settings_commercial_registration_valid
        CHECK (commercial_registration IS NULL OR char_length(commercial_registration) BETWEEN 1 AND 40),
    ADD COLUMN tax_number TEXT CONSTRAINT shop_settings_tax_number_valid
        CHECK (tax_number IS NULL OR char_length(tax_number) BETWEEN 1 AND 40);

-- A staff member's own profile picture in this shop, like party_avatars:
-- the browser shrinks it first, one small image per person, kept apart from
-- the users row so lists never load it.
CREATE TABLE user_avatars (
    user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    bytes BYTEA NOT NULL CONSTRAINT user_avatars_size_valid
        CHECK (octet_length(bytes) BETWEEN 1 AND 131072),
    mime TEXT NOT NULL CONSTRAINT user_avatars_mime_valid
        CHECK (mime IN ('image/png', 'image/webp', 'image/jpeg')),
    sha256 TEXT NOT NULL CONSTRAINT user_avatars_sha256_valid
        CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Settings › Communication: which emails a person gets about this shop.
-- No row means the defaults below.
CREATE TABLE user_notification_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    payment_received BOOLEAN NOT NULL DEFAULT TRUE,
    invoice_overdue BOOLEAN NOT NULL DEFAULT TRUE,
    quote_decided BOOLEAN NOT NULL DEFAULT TRUE,
    weekly_summary BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Two-factor sign-in for single-shop accounts (managed identities keep theirs
-- in the control plane). The base32 secret exists from setup; enabled_at is
-- set once a code proves the app has it. last_step blocks code reuse.
-- Recovery codes are stored as SHA-256 hashes and removed when used.
-- Five wrong codes in a row lock the factor until locked_until.
CREATE TABLE user_two_factor (
    user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    secret TEXT NOT NULL CONSTRAINT user_two_factor_secret_valid
        CHECK (secret ~ '^[A-Z2-7]{32}$'),
    enabled_at TIMESTAMPTZ,
    last_step BIGINT,
    recovery_hashes TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT user_two_factor_recovery_valid
        CHECK (cardinality(recovery_hashes) <= 10),
    failed_attempts INTEGER NOT NULL DEFAULT 0 CONSTRAINT user_two_factor_failed_valid
        CHECK (failed_attempts BETWEEN 0 AND 5),
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
