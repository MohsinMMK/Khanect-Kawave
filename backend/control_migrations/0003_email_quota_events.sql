-- Lane B follow-up: true durable rolling-24h quota events.
--
-- `email_quota.sent_count/window_start` was a fixed window, not the
-- declared rolling ceiling, and concurrent first reservations could both
-- read an absent row. Reservations are now per-send events; the cap
-- counts events in the trailing 24h at reservation time under the
-- service-row lock. `email_quota` remains for durable pacing
-- (`last_send_at`) only; its counter columns stay unused.

CREATE TABLE IF NOT EXISTS kawave_control.email_send_events (
    service TEXT NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT email_send_events_service_check CHECK (service <> '')
);

CREATE INDEX IF NOT EXISTS email_send_events_service_time_idx
    ON kawave_control.email_send_events (service, sent_at);
