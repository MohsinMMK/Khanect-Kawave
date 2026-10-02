-- Per-line dispatched legacy remainder for transfer lot settlement.
-- A leg dispatched while untracked may move untracked/legacy units alongside
-- identified lots; settlement (receipt/return/loss) after re-enabling tracking
-- must honor that dispatch-time provenance instead of the current setting.
-- Pre-existing rows are backfilled below from provable outstanding remainders
-- (dispatched minus settled financial quantities minus transfer-scoped
-- identified transit balances), so mixed and partially settled pre-migration
-- transfers keep exact settlement without fabricating identity.
ALTER TABLE inventory_transfer_lines
    ADD COLUMN IF NOT EXISTS lot_legacy_remaining NUMERIC(20, 4) NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'inventory_transfer_lines_legacy_remaining_valid'
    ) THEN
        ALTER TABLE inventory_transfer_lines
            ADD CONSTRAINT inventory_transfer_lines_legacy_remaining_valid
            CHECK (lot_legacy_remaining >= 0);
    END IF;
END
$$;

-- Backfill provable outstanding legacy remainders for pre-migration lines.
-- Read-only over historical stock/value events: only the new budget column is
-- written. Per quantity line: outstanding financial transit remainder minus
-- the transfer's scoped identified transit lot balance. Pure legacy legs keep
-- their full remainder; mixed legs keep exactly the untracked portion;
-- partially settled legs keep only what is still undelivered; fully
-- identified or fully settled legs keep zero (strict, as before).
UPDATE inventory_transfer_lines AS line
SET lot_legacy_remaining = GREATEST(
    0,
    line.dispatched_quantity
        - line.received_quantity
        - line.returned_quantity
        - line.lost_quantity
        - COALESCE(
            (
                SELECT SUM(quantity)
                FROM inventory_lot_events AS scoped
                WHERE scoped.transfer_id = line.transfer_id
                  AND scoped.variant_id = line.variant_id
                  AND scoped.location_id = 'loc_transit'
                  AND scoped.lot_id IS NOT NULL
            ),
            0
        )
)
WHERE line.device_id IS NULL;
