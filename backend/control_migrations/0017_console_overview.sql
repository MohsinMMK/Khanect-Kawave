-- Console overview, activity log and operator email choices (CON-6, owner
-- decision 24 Oct 2026, `docs/specs/platform.md`, Approved Console
-- contract).
--
-- `console_daily_totals` keeps one value per day and metric, collected once
-- the day has ended in Qatar, so trends do not depend on sessions that
-- expire later. Internal shops are left out. Values are never rewritten.

CREATE TABLE kawave_control.console_daily_totals (
    day DATE NOT NULL,
    metric TEXT NOT NULL CONSTRAINT console_daily_totals_metric_valid
        CHECK (metric IN ('signups', 'active_shops', 'active_people')),
    value BIGINT NOT NULL CONSTRAINT console_daily_totals_value_valid CHECK (value >= 0),
    collected_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (day, metric)
);

-- Which Console emails each operator wants. New shops, long waits and
-- failed email are on by default; the morning summary is off.
ALTER TABLE kawave_control.console_operators
    ADD COLUMN notify_new_shop BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN notify_long_wait BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN notify_failed_email BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN notify_daily_summary BOOLEAN NOT NULL DEFAULT false;

-- One row per email sent to an operator, so a worker pass never sends the
-- same notice twice. `subject` is what the notice is about: a shop and its
-- request time, or a day. Rows older than 90 days are removed.
CREATE TABLE kawave_control.console_notices (
    operator_id TEXT NOT NULL
        REFERENCES kawave_control.console_operators (operator_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CONSTRAINT console_notices_kind_valid
        CHECK (kind IN ('new_shop', 'long_wait', 'failed_email', 'daily_summary')),
    subject TEXT NOT NULL CONSTRAINT console_notices_subject_valid
        CHECK (char_length(subject) BETWEEN 1 AND 128),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (operator_id, kind, subject)
);

CREATE INDEX console_notices_sent_idx ON kawave_control.console_notices (sent_at);

-- The Activity log reads newest first, for everything or one target.
CREATE INDEX console_audit_time_idx
    ON kawave_control.console_audit (occurred_at DESC, audit_id DESC);
CREATE INDEX console_audit_target_idx
    ON kawave_control.console_audit (target_id, occurred_at DESC)
    WHERE target_id IS NOT NULL;
