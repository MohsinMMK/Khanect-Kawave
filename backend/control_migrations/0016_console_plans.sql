-- Console plans and limits (CON-5, owner decision 24 Oct 2026,
-- `docs/specs/platform.md`, Plans and limits).
--
-- A plan sets limits, never charges. A null limit means no limit. One plan
-- is the default for new shops; a shop whose trial has ended falls back to
-- it. Every shop that exists today starts on Unlimited, so nothing changes
-- the day this ships. Tills have no limit: policy allows one open till.

CREATE TABLE kawave_control.console_plans (
    plan_id TEXT PRIMARY KEY,
    name TEXT NOT NULL CONSTRAINT console_plans_name_valid
        CHECK (char_length(name) BETWEEN 1 AND 60),
    max_members INTEGER CONSTRAINT console_plans_members_valid
        CHECK (max_members IS NULL OR max_members >= 1),
    max_owners INTEGER CONSTRAINT console_plans_owners_valid
        CHECK (max_owners IS NULL OR max_owners >= 1),
    max_accountants INTEGER CONSTRAINT console_plans_accountants_valid
        CHECK (max_accountants IS NULL OR max_accountants >= 0),
    max_cashiers INTEGER CONSTRAINT console_plans_cashiers_valid
        CHECK (max_cashiers IS NULL OR max_cashiers >= 0),
    max_locations INTEGER CONSTRAINT console_plans_locations_valid
        CHECK (max_locations IS NULL OR max_locations >= 1),
    max_products INTEGER CONSTRAINT console_plans_products_valid
        CHECK (max_products IS NULL OR max_products >= 0),
    max_document_emails_per_day INTEGER CONSTRAINT console_plans_document_emails_valid
        CHECK (max_document_emails_per_day IS NULL OR max_document_emails_per_day >= 0),
    -- Feature switches that are on, from the fixed list in code.
    features TEXT[] NOT NULL DEFAULT '{}' CONSTRAINT console_plans_features_valid
        CHECK (features <@ ARRAY['document_email']::TEXT[]),
    is_default BOOLEAN NOT NULL DEFAULT false,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX console_plans_name_key
    ON kawave_control.console_plans (lower(name));
CREATE UNIQUE INDEX console_plans_one_default
    ON kawave_control.console_plans (is_default) WHERE is_default;

-- Each shop's plan and optional trial end.
CREATE TABLE kawave_control.business_plans (
    business_id TEXT PRIMARY KEY REFERENCES kawave_control.businesses (business_id),
    plan_id TEXT NOT NULL REFERENCES kawave_control.console_plans (plan_id),
    trial_ends_at TIMESTAMPTZ,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX business_plans_plan_idx ON kawave_control.business_plans (plan_id);

-- A shop's own extra for one limit, with an optional end date. Setting the
-- same limit again replaces it.
CREATE TABLE kawave_control.business_allowances (
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    limit_key TEXT NOT NULL CONSTRAINT business_allowances_limit_valid
        CHECK (limit_key IN ('members', 'owners', 'accountants', 'cashiers',
                             'locations', 'products', 'document_emails')),
    extra INTEGER NOT NULL CONSTRAINT business_allowances_extra_valid
        CHECK (extra BETWEEN 1 AND 100000),
    ends_at TIMESTAMPTZ,
    created_by_operator_id TEXT NOT NULL
        REFERENCES kawave_control.console_operators (operator_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (business_id, limit_key)
);

INSERT INTO kawave_control.console_plans (plan_id, name, features, is_default)
VALUES ('unlimited', 'Unlimited', ARRAY['document_email'], false);

INSERT INTO kawave_control.console_plans
    (plan_id, name, max_members, max_owners, max_locations, features, is_default)
VALUES ('starter', 'Starter', 3, 1, 1, ARRAY['document_email'], true);

INSERT INTO kawave_control.business_plans (business_id, plan_id)
SELECT business_id, 'unlimited' FROM kawave_control.businesses;
