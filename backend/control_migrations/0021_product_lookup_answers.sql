-- Scan to fill's outside answers, kept per source so a repeated scan, a
-- restart or another shop spends no look-up quota (owner request 27 Oct
-- 2026, `docs/development.md` Product lookups).
--
-- One row is what one source said about one code: the product facts, or
-- NULL when it had nothing. A found answer is kept 30 days and a miss 7;
-- a refusal, limit or failure is never stored, so that source is asked
-- again on the next scan. Adding a source later asks only that source.
--
-- Rows hold public product data keyed by a retail barcode or a TAC (the
-- first 8 IMEI digits, never a full IMEI). No shop, person or sale is
-- recorded. `format` is the facts layout; rows of an older layout are
-- asked again.

CREATE TABLE kawave_control.product_lookup_answers (
    code_kind TEXT NOT NULL CONSTRAINT product_lookup_answers_code_kind_valid
        CHECK (code_kind IN ('barcode', 'tac')),
    code TEXT NOT NULL CONSTRAINT product_lookup_answers_code_valid
        CHECK (code ~ '^[0-9]{8,14}$'),
    source TEXT NOT NULL CONSTRAINT product_lookup_answers_source_valid
        CHECK (source ~ '^[a-z0-9_]{1,40}$'),
    facts JSONB CONSTRAINT product_lookup_answers_facts_valid
        CHECK (facts IS NULL OR jsonb_typeof(facts) = 'object'),
    format SMALLINT NOT NULL CONSTRAINT product_lookup_answers_format_valid
        CHECK (format > 0),
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT product_lookup_answers_expiry_valid CHECK (expires_at > fetched_at),
    PRIMARY KEY (code_kind, code, source)
);

CREATE INDEX product_lookup_answers_expiry_idx
    ON kawave_control.product_lookup_answers (expires_at);
