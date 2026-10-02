-- Lane B: sealed transactional email outbox (control plane).
--
-- Ownership: foundation lane (A) supplies the `kawave_control` schema and
-- the control-plane migration ledger/migrator later. This file MUST NOT
-- create the schema or any ledger table; it only declares email tables
-- inside the existing `kawave_control` schema.
--
-- Secrets: `envelope` holds an AES-256-GCM sealed full message (subject,
-- HTML/text bodies including raw capability links) under the separately
-- configured KHANECT_EMAIL_OUTBOX_KEY. NO column holds plaintext links,
-- tokens, subjects or bodies. Dispatcher decrypts only in memory and
-- purges the envelope (`''`) on sent/expired/dead states. `last_error`
-- holds sanitized labels only, never secrets.
--
-- Leases: dispatcher claims with FOR UPDATE SKIP LOCKED (one winner),
-- proves owner + claim_version on every ack. Attempts increment only on
-- real retry marks, never on claim, so crashes never burn retries.
-- Quota: durable rolling-24h counter + durable pacing in email_quota so
-- dispatcher restarts cannot exceed the free-tier ceiling.

CREATE TABLE IF NOT EXISTS kawave_control.email_outbox (
    -- TEXT id (uuid hex) matches repo identifier style; no pgcrypto needed.
    id TEXT PRIMARY KEY,
    -- Plaintext routing metadata only. Never links/tokens/bodies.
    recipient TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    purpose TEXT NOT NULL,
    priority SMALLINT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    -- Sealed full message. Purged on every terminal/expiry path.
    envelope TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    not_before TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    leased_until TIMESTAMPTZ,
    leased_by TEXT,
    claim_version INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    sent_at TIMESTAMPTZ,
    CONSTRAINT email_outbox_status_check
        CHECK (status IN ('pending', 'leased', 'sent', 'expired', 'dead'))
);

CREATE INDEX IF NOT EXISTS email_outbox_due_idx
    ON kawave_control.email_outbox (status, not_before);
CREATE INDEX IF NOT EXISTS email_outbox_expiry_idx
    ON kawave_control.email_outbox (expires_at);

-- Durable dispatcher quota: one row per service. Reserved before any
-- provider send; survives restarts. Never auto-upgrades/overages.
CREATE TABLE IF NOT EXISTS kawave_control.email_quota (
    service TEXT PRIMARY KEY,
    window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_count INTEGER NOT NULL DEFAULT 0,
    last_send_at TIMESTAMPTZ
);
