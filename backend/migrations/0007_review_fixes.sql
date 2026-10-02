-- Review fixes: one owner, card settlement source matching, nullable operational idempotency.

CREATE UNIQUE INDEX users_one_owner
    ON users ((TRUE))
    WHERE role = 'owner';

CREATE TABLE card_settlement_sources (
    id TEXT PRIMARY KEY,
    card_settlement_id TEXT NOT NULL REFERENCES card_settlements (id),
    recorded_settlement_id TEXT NOT NULL REFERENCES recorded_settlements (id),
    amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX card_settlement_sources_settlement_idx
    ON card_settlement_sources (card_settlement_id);

CREATE INDEX card_settlement_sources_recorded_idx
    ON card_settlement_sources (recorded_settlement_id);

CREATE UNIQUE INDEX card_settlements_terminal_reference_uidx
    ON card_settlements (terminal_reference)
    WHERE terminal_reference IS NOT NULL AND btrim(terminal_reference) <> '';
