-- C1 credential throttle (control plane).
--
-- Mirrors the business-schema `login_throttle` contract for managed
-- (canonical email) login, resolved through the control pool pinned to
-- `kawave_control`. The legacy business pool keeps its own public-schema
-- table; managed login never touches the legacy/public tenant. Keys are
-- `ip + normalized email`, same window/blocked semantics as legacy.

CREATE TABLE IF NOT EXISTS kawave_control.login_throttle (
    throttle_key TEXT PRIMARY KEY,
    failure_count INTEGER NOT NULL,
    window_started_at TIMESTAMPTZ NOT NULL,
    blocked_until TIMESTAMPTZ
);
