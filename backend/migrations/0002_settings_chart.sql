-- Shop policy and chart of accounts. No opening balances here.

CREATE TABLE shop_settings (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    shop_name TEXT NOT NULL DEFAULT 'Khanect shop',
    base_currency TEXT NOT NULL DEFAULT 'QAR' CHECK (base_currency = 'QAR'),
    money_scale SMALLINT NOT NULL DEFAULT 2 CHECK (money_scale = 2),
    rounding_mode TEXT NOT NULL DEFAULT 'half_up_away'
        CHECK (rounding_mode = 'half_up_away'),
    tax_treatment TEXT NOT NULL DEFAULT 'not_configured',
    tax_configured BOOLEAN NOT NULL DEFAULT FALSE,
    tax_applied BOOLEAN NOT NULL DEFAULT FALSE,
    compliance_certified BOOLEAN NOT NULL DEFAULT FALSE
        CHECK (compliance_certified = FALSE),
    not_legal_guidance BOOLEAN NOT NULL DEFAULT TRUE
        CHECK (not_legal_guidance = TRUE),
    device_cost_method TEXT NOT NULL DEFAULT 'specific_identification'
        CHECK (device_cost_method = 'specific_identification'),
    accessory_cost_method TEXT NOT NULL DEFAULT 'moving_weighted_average'
        CHECK (accessory_cost_method = 'moving_weighted_average'),
    accessory_cost_policy_status TEXT NOT NULL
        DEFAULT 'provisional_review_before_business_use',
    allow_retrospective_recosting BOOLEAN NOT NULL DEFAULT FALSE
        CHECK (allow_retrospective_recosting = FALSE),
    allow_backdated_posting BOOLEAN NOT NULL DEFAULT FALSE
        CHECK (allow_backdated_posting = FALSE),
    warranty_terms_text TEXT NOT NULL DEFAULT '',
    warranty_duration_days INTEGER CHECK (
        warranty_duration_days IS NULL OR warranty_duration_days >= 0
    ),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT REFERENCES users (id),
    CHECK (tax_applied = FALSE OR tax_configured = TRUE)
);

CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    nature TEXT NOT NULL CHECK (
        nature IN ('asset', 'liability', 'equity', 'revenue', 'expense')
    ),
    report_group TEXT NOT NULL,
    account_purpose TEXT NOT NULL UNIQUE,
    is_control BOOLEAN NOT NULL DEFAULT FALSE,
    manual_posting_allowed BOOLEAN NOT NULL DEFAULT TRUE,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE accounting_periods (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    closed_at TIMESTAMPTZ,
    closed_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (starts_on <= ends_on),
    CHECK (
        (status = 'open' AND closed_at IS NULL AND closed_by_user_id IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL)
    )
);

CREATE INDEX accounting_periods_range_idx ON accounting_periods (starts_on, ends_on);
