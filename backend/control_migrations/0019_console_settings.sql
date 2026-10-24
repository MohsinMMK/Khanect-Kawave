-- Sign-up controls, announcements and Console roles (CON-8, owner decision
-- 24 Oct 2026, `docs/specs/platform.md`, Approved Console contract).
--
-- `console_settings` is one row. The server environment still decides
-- whether sign-up and Google sign-up can happen at all; these settings can
-- only close them further. A shop that finishes setup while approval is
-- off is let in at once (`access_approved_via = 'automatic'`).
--
-- Announcements are never deleted: ending one sets `ended_at`. A person's
-- dismissal of one is a row in `console_announcement_dismissals`.

CREATE TABLE kawave_control.console_settings (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CONSTRAINT console_settings_one_row
        CHECK (singleton),
    signup_open BOOLEAN NOT NULL DEFAULT TRUE,
    google_signup_open BOOLEAN NOT NULL DEFAULT TRUE,
    approval_required BOOLEAN NOT NULL DEFAULT TRUE,
    -- NULL: shops from every country. Otherwise ISO 3166-1 alpha-2 codes.
    allowed_countries TEXT[] CONSTRAINT console_settings_countries_valid
        CHECK (allowed_countries IS NULL
               OR (cardinality(allowed_countries) BETWEEN 1 AND 250
                   AND array_to_string(allowed_countries, ',') ~ '^[A-Z]{2}(,[A-Z]{2})*$')),
    -- Email domains that cannot sign up (lowercase, checked by the API).
    blocked_email_domains TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT console_settings_domains_valid
        CHECK (cardinality(blocked_email_domains) <= 500
               AND array_to_string(blocked_email_domains, ',') !~ '[[:cntrl:][:space:][:upper:]]'),
    -- While now() is in the window, shop staff can read but not change.
    maintenance_starts_at TIMESTAMPTZ,
    maintenance_ends_at TIMESTAMPTZ,
    version INTEGER NOT NULL DEFAULT 1 CONSTRAINT console_settings_version_valid
        CHECK (version >= 1),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- The operator id of the last change; NULL until the first one.
    updated_by TEXT,
    CONSTRAINT console_settings_maintenance_shape
        CHECK ((maintenance_starts_at IS NULL) = (maintenance_ends_at IS NULL)
               AND (maintenance_ends_at IS NULL OR maintenance_ends_at > maintenance_starts_at))
);

INSERT INTO kawave_control.console_settings DEFAULT VALUES;

CREATE TABLE kawave_control.console_announcements (
    announcement_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CONSTRAINT console_announcements_kind_valid
        CHECK (kind IN ('news', 'maintenance', 'problem')),
    -- all: every shop; shops: the listed shops; country: shops in one country.
    audience TEXT NOT NULL CONSTRAINT console_announcements_audience_valid
        CHECK (audience IN ('all', 'shops', 'country')),
    business_ids TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT console_announcements_shops_valid
        CHECK (cardinality(business_ids) <= 500),
    country_code TEXT CONSTRAINT console_announcements_country_valid
        CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
    title_en TEXT NOT NULL CONSTRAINT console_announcements_title_en_valid
        CHECK (char_length(title_en) BETWEEN 1 AND 120 AND title_en !~ '[[:cntrl:]]'),
    body_en TEXT NOT NULL DEFAULT '' CONSTRAINT console_announcements_body_en_valid
        CHECK (char_length(body_en) <= 1000),
    -- Empty Arabic words show the English ones.
    title_ar TEXT NOT NULL DEFAULT '' CONSTRAINT console_announcements_title_ar_valid
        CHECK (char_length(title_ar) <= 120 AND title_ar !~ '[[:cntrl:]]'),
    body_ar TEXT NOT NULL DEFAULT '' CONSTRAINT console_announcements_body_ar_valid
        CHECK (char_length(body_ar) <= 1000),
    starts_at TIMESTAMPTZ NOT NULL,
    -- NULL: shows until someone ends it.
    ends_at TIMESTAMPTZ,
    dismissible BOOLEAN NOT NULL DEFAULT TRUE,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ,
    ended_by TEXT,
    CONSTRAINT console_announcements_window_valid
        CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT console_announcements_audience_shape
        CHECK ((audience = 'shops') = (cardinality(business_ids) > 0)
               AND (audience = 'country') = (country_code IS NOT NULL)),
    CONSTRAINT console_announcements_ended_shape
        CHECK ((ended_at IS NULL) = (ended_by IS NULL))
);

CREATE INDEX console_announcements_live_idx
    ON kawave_control.console_announcements (starts_at)
    WHERE ended_at IS NULL;

CREATE TABLE kawave_control.console_announcement_dismissals (
    announcement_id TEXT NOT NULL
        REFERENCES kawave_control.console_announcements (announcement_id) ON DELETE CASCADE,
    identity_id TEXT NOT NULL
        REFERENCES kawave_control.identities (identity_id) ON DELETE CASCADE,
    dismissed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (announcement_id, identity_id)
);

ALTER TABLE kawave_control.businesses
    DROP CONSTRAINT businesses_access_approved_via_check,
    ADD CONSTRAINT businesses_access_approved_via_check
        CHECK (access_approved_via IS NULL
               OR access_approved_via IN ('code', 'link', 'command', 'console', 'automatic'));
