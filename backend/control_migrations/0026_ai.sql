-- AI answers: who pays, plans, payments, questions and a shop's own key
-- (`docs/specs/ai.md`, Control migration 0026).
--
-- Everything is in the control schema, so a shop's export never holds a key.
-- The shop key of every table is the managed business id, or `legacy-public`
-- for the original shop; that shop has no `businesses` row, so these tables
-- have no foreign key to it. Person, agent, chat and question ids belong to
-- the shop's own schema and are unique only together with the shop.
--
-- Usage keeps no question or answer text.

CREATE TABLE kawave_control.ai_service (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CONSTRAINT ai_service_one_row CHECK (singleton),
    paused BOOLEAN NOT NULL DEFAULT false,
    -- What owners read under a request to pay.
    how_to_pay TEXT NOT NULL DEFAULT '' CONSTRAINT ai_service_how_to_pay_valid
        CHECK (char_length(how_to_pay) <= 2000),
    -- The most questions all shops together ask on Kawave's key in a day.
    daily_questions INTEGER NOT NULL DEFAULT 1000 CONSTRAINT ai_service_daily_questions_valid
        CHECK (daily_questions BETWEEN 0 AND 1000000),
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO kawave_control.ai_service DEFAULT VALUES;

CREATE TABLE kawave_control.ai_plans (
    plan_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CONSTRAINT ai_plans_kind_valid CHECK (kind IN ('plan', 'extra')),
    name TEXT NOT NULL CONSTRAINT ai_plans_name_valid
        CHECK (char_length(name) BETWEEN 1 AND 60),
    -- A month for a plan, once for an extra pack.
    questions INTEGER NOT NULL CONSTRAINT ai_plans_questions_valid
        CHECK (questions BETWEEN 1 AND 1000000),
    currency TEXT NOT NULL CONSTRAINT ai_plans_currency_valid CHECK (currency ~ '^[A-Z]{3}$'),
    -- The whole price for 1, 6 or 12 months; null is not offered.
    price_1 NUMERIC(12, 3) CONSTRAINT ai_plans_price_1_valid CHECK (price_1 > 0),
    price_6 NUMERIC(12, 3) CONSTRAINT ai_plans_price_6_valid CHECK (price_6 > 0),
    price_12 NUMERIC(12, 3) CONSTRAINT ai_plans_price_12_valid CHECK (price_12 > 0),
    offered BOOLEAN NOT NULL DEFAULT false,
    position INTEGER NOT NULL DEFAULT 0 CONSTRAINT ai_plans_position_valid
        CHECK (position BETWEEN 0 AND 10000),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT ai_plans_extra_shape
        CHECK (kind = 'plan' OR (price_6 IS NULL AND price_12 IS NULL)),
    CONSTRAINT ai_plans_offered_priced
        CHECK (NOT offered OR COALESCE(price_1, price_6, price_12) IS NOT NULL)
);

CREATE UNIQUE INDEX ai_plans_name_key ON kawave_control.ai_plans (lower(name));

-- One row per shop; a shop without one is `off` with no limits.
CREATE TABLE kawave_control.ai_settings (
    business_id TEXT PRIMARY KEY,
    payer TEXT NOT NULL DEFAULT 'off' CONSTRAINT ai_settings_payer_valid
        CHECK (payer IN ('off', 'kawave', 'own_key')),
    person_limit INTEGER CONSTRAINT ai_settings_person_limit_valid
        CHECK (person_limit BETWEEN 1 AND 100000),
    month_limit INTEGER CONSTRAINT ai_settings_month_limit_valid
        CHECK (month_limit BETWEEN 1 AND 100000),
    version INTEGER NOT NULL DEFAULT 1,
    -- The shop user who changed it last; null when Kawave did.
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE SEQUENCE kawave_control.ai_payment_code_seq START 1001;

CREATE TABLE kawave_control.ai_requests (
    request_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    -- What the owner writes on the payment.
    code TEXT NOT NULL CONSTRAINT ai_requests_code_key UNIQUE
        CONSTRAINT ai_requests_code_valid CHECK (code ~ '^AI-[0-9]{4,12}$'),
    plan_id TEXT NOT NULL REFERENCES kawave_control.ai_plans (plan_id),
    kind TEXT NOT NULL CONSTRAINT ai_requests_kind_valid CHECK (kind IN ('plan', 'extra')),
    plan_name TEXT NOT NULL,
    months INTEGER NOT NULL CONSTRAINT ai_requests_months_valid CHECK (months IN (1, 6, 12)),
    questions INTEGER NOT NULL CONSTRAINT ai_requests_questions_valid CHECK (questions > 0),
    -- The price shown when the owner asked.
    amount NUMERIC(12, 3) NOT NULL CONSTRAINT ai_requests_amount_valid CHECK (amount > 0),
    currency TEXT NOT NULL CONSTRAINT ai_requests_currency_valid CHECK (currency ~ '^[A-Z]{3}$'),
    status TEXT NOT NULL DEFAULT 'open' CONSTRAINT ai_requests_status_valid
        CHECK (status IN ('open', 'paid', 'cancelled')),
    requested_by TEXT NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    closed_at TIMESTAMPTZ,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    CONSTRAINT ai_requests_idempotency_key UNIQUE (business_id, idempotency_key),
    CONSTRAINT ai_requests_closed_shape CHECK ((status = 'open') = (closed_at IS NULL))
);

CREATE UNIQUE INDEX ai_requests_one_open
    ON kawave_control.ai_requests (business_id) WHERE status = 'open';

-- Append-only. A mistake is corrected with a reversal, whose amount is the
-- payment's with a minus sign.
CREATE TABLE kawave_control.ai_payments (
    payment_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    kind TEXT NOT NULL CONSTRAINT ai_payments_kind_valid
        CHECK (kind IN ('plan', 'extra', 'reversal')),
    plan_id TEXT NOT NULL REFERENCES kawave_control.ai_plans (plan_id),
    plan_name TEXT NOT NULL,
    months INTEGER NOT NULL CONSTRAINT ai_payments_months_valid CHECK (months IN (1, 6, 12)),
    questions INTEGER NOT NULL CONSTRAINT ai_payments_questions_valid CHECK (questions > 0),
    amount NUMERIC(12, 3) NOT NULL,
    currency TEXT NOT NULL CONSTRAINT ai_payments_currency_valid CHECK (currency ~ '^[A-Z]{3}$'),
    method TEXT NOT NULL CONSTRAINT ai_payments_method_valid
        CHECK (method IN ('bank_transfer', 'cash', 'card', 'other')),
    reference TEXT NOT NULL DEFAULT '' CONSTRAINT ai_payments_reference_valid
        CHECK (char_length(reference) <= 120),
    received_on DATE NOT NULL,
    request_id TEXT CONSTRAINT ai_payments_request_key UNIQUE
        REFERENCES kawave_control.ai_requests (request_id),
    operator_id TEXT NOT NULL REFERENCES kawave_control.console_operators (operator_id),
    -- Unique, so a payment is reversed once.
    reverses_payment_id TEXT CONSTRAINT ai_payments_reversed_once UNIQUE
        REFERENCES kawave_control.ai_payments (payment_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT ai_payments_reversal_shape CHECK (
        (kind = 'reversal' AND reverses_payment_id IS NOT NULL AND amount < 0
         AND request_id IS NULL)
        OR (kind <> 'reversal' AND reverses_payment_id IS NULL AND amount > 0)
    )
);

CREATE INDEX ai_payments_shop_idx ON kawave_control.ai_payments (business_id, created_at DESC);

CREATE FUNCTION kawave_control.ai_payments_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ai_payments is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER ai_payments_no_change
    BEFORE UPDATE OR DELETE ON kawave_control.ai_payments
    FOR EACH ROW EXECUTE FUNCTION kawave_control.ai_payments_append_only();
CREATE TRIGGER ai_payments_no_truncate
    BEFORE TRUNCATE ON kawave_control.ai_payments
    FOR EACH STATEMENT EXECUTE FUNCTION kawave_control.ai_payments_append_only();

CREATE TABLE kawave_control.ai_allowances (
    allowance_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    source TEXT NOT NULL CONSTRAINT ai_allowances_source_valid
        CHECK (source IN ('plan', 'extra', 'gift')),
    questions INTEGER NOT NULL CONSTRAINT ai_allowances_questions_valid
        CHECK (questions BETWEEN 1 AND 1000000),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    -- A plan month is `first_start` + `month_no` months, so a short month
    -- never moves the day the later months start on.
    first_start TIMESTAMPTZ,
    month_no INTEGER CONSTRAINT ai_allowances_month_no_valid CHECK (month_no >= 0),
    payment_id TEXT REFERENCES kawave_control.ai_payments (payment_id),
    -- The operator who gave a gift.
    operator_id TEXT REFERENCES kawave_control.console_operators (operator_id),
    cancelled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT ai_allowances_term_valid CHECK (starts_at < ends_at),
    CONSTRAINT ai_allowances_source_shape CHECK (
        (source = 'plan' AND payment_id IS NOT NULL AND first_start IS NOT NULL
         AND month_no IS NOT NULL)
        OR (source = 'extra' AND payment_id IS NOT NULL AND first_start IS NULL
            AND month_no IS NULL)
        OR (source = 'gift' AND payment_id IS NULL AND operator_id IS NOT NULL
            AND first_start IS NULL AND month_no IS NULL)
    )
);

CREATE INDEX ai_allowances_shop_idx
    ON kawave_control.ai_allowances (business_id, ends_at);
CREATE INDEX ai_allowances_payment_idx ON kawave_control.ai_allowances (payment_id);

-- One row per attempt at a question: `held`, then once `answered` or
-- `released`.
CREATE TABLE kawave_control.ai_usage (
    usage_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    allowance_id TEXT REFERENCES kawave_control.ai_allowances (allowance_id),
    payer TEXT NOT NULL CONSTRAINT ai_usage_payer_valid CHECK (payer IN ('kawave', 'own_key')),
    -- Which saved key was used, so a late refusal never marks a newer key.
    key_id TEXT,
    provider TEXT NOT NULL CONSTRAINT ai_usage_provider_valid
        CHECK (provider IN ('openai', 'deepseek')),
    model TEXT NOT NULL,
    person_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'held' CONSTRAINT ai_usage_status_valid
        CHECK (status IN ('held', 'answered', 'released')),
    stop_code TEXT CONSTRAINT ai_usage_stop_code_valid
        CHECK (stop_code ~ '^ai_[a-z_]{1,40}$'),
    lookups TEXT[] NOT NULL DEFAULT '{}',
    tokens_in BIGINT CONSTRAINT ai_usage_tokens_in_valid CHECK (tokens_in >= 0),
    tokens_cached BIGINT CONSTRAINT ai_usage_tokens_cached_valid CHECK (tokens_cached >= 0),
    tokens_out BIGINT CONSTRAINT ai_usage_tokens_out_valid CHECK (tokens_out >= 0),
    -- Millionths of a US dollar; null when the price is not known.
    cost_micros BIGINT CONSTRAINT ai_usage_cost_valid CHECK (cost_micros >= 0),
    taken_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    finished_at TIMESTAMPTZ,
    CONSTRAINT ai_usage_payer_shape CHECK (
        (payer = 'kawave' AND allowance_id IS NOT NULL AND key_id IS NULL)
        OR (payer = 'own_key' AND allowance_id IS NULL AND key_id IS NOT NULL)
    ),
    CONSTRAINT ai_usage_status_shape CHECK (
        (status = 'held') = (finished_at IS NULL)
        AND (status = 'released') = (stop_code IS NOT NULL)
    )
);

CREATE UNIQUE INDEX ai_usage_one_held_per_chat
    ON kawave_control.ai_usage (business_id, chat_id) WHERE status = 'held';
CREATE UNIQUE INDEX ai_usage_question_once
    ON kawave_control.ai_usage (business_id, question_id) WHERE status IN ('held', 'answered');
CREATE INDEX ai_usage_question_idx
    ON kawave_control.ai_usage (business_id, question_id, taken_at DESC);
CREATE INDEX ai_usage_shop_idx ON kawave_control.ai_usage (business_id, taken_at);
CREATE INDEX ai_usage_allowance_idx
    ON kawave_control.ai_usage (allowance_id) WHERE status IN ('held', 'answered');
CREATE INDEX ai_usage_kawave_day_idx
    ON kawave_control.ai_usage (taken_at) WHERE payer = 'kawave';
-- The Console's month, every shop together.
CREATE INDEX ai_usage_month_idx ON kawave_control.ai_usage (taken_at);
CREATE INDEX ai_usage_held_idx ON kawave_control.ai_usage (taken_at) WHERE status = 'held';

CREATE TABLE kawave_control.ai_keys (
    business_id TEXT PRIMARY KEY,
    -- New for every saved key.
    key_id TEXT NOT NULL CONSTRAINT ai_keys_key_id_key UNIQUE,
    provider TEXT NOT NULL CONSTRAINT ai_keys_provider_valid
        CHECK (provider IN ('openai', 'deepseek')),
    sealed_key TEXT NOT NULL CONSTRAINT ai_keys_sealed_valid
        CHECK (char_length(sealed_key) BETWEEN 1 AND 2000),
    last_four TEXT NOT NULL CONSTRAINT ai_keys_last_four_valid
        CHECK (char_length(last_four) = 4),
    added_by TEXT NOT NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    checked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    status TEXT NOT NULL CONSTRAINT ai_keys_status_valid
        CHECK (status IN ('ok', 'refused', 'no_credit')),
    -- When it stopped working; kept until it works again.
    failing_since TIMESTAMPTZ,
    CONSTRAINT ai_keys_failing_shape CHECK ((status = 'ok') = (failing_since IS NULL))
);

-- Owner emails already queued, so each goes once.
CREATE TABLE kawave_control.ai_notices (
    notice_key TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    kind TEXT NOT NULL CONSTRAINT ai_notices_kind_valid
        CHECK (kind IN ('paid', 'ends_14', 'ends_3', 'ended', 'used_80', 'used_100',
                        'key_stopped')),
    queued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ai_notices_shop_idx ON kawave_control.ai_notices (business_id, queued_at DESC);
