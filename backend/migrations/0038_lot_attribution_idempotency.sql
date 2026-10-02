-- Attribution idempotency: retrying an attribution must replay, never
-- double-attribute. Per-actor key scope mirrors the ledger idempotency
-- pattern; pre-existing rows keep NULL keys.
ALTER TABLE inventory_lot_attributions
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS payload_hash TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS inventory_lot_attributions_idempotency_unique
    ON inventory_lot_attributions (created_by_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
