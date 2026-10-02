-- Phase 4 posting + transfers (S2=A, T1=A, T2=A).
-- Reuses doc_type 'inventory_adjustment' and event_kind 'adjustment' so no
-- ledger/kind check rewrites. Transfer dispatch/receipt/return move stock
-- value only (no GL: same inventory control account, no P&L). Shortage,
-- surplus, standalone adjustments, and transit loss post GL through dedicated
-- inventory-loss expense / inventory-gain income accounts.

-- Preserve user accounts occupying preferred codes (or IDs). Seed uses this
-- same provisioning routine, serialized with account writers.
CREATE OR REPLACE FUNCTION provision_inventory_posting_accounts()
RETURNS VOID AS $$
DECLARE
    spec RECORD;
    candidate TEXT;
    suffix INTEGER;
BEGIN
    LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
    FOR spec IN SELECT * FROM (VALUES
        ('6200', 'Inventory loss', 'expense', 'operating_expenses', 'inventory_loss'),
        ('4200', 'Inventory gain', 'revenue', 'income', 'inventory_gain')
    ) AS specs(code, name, nature, report_group, purpose)
    LOOP
        IF EXISTS (SELECT 1 FROM accounts WHERE account_purpose = spec.purpose) THEN
            CONTINUE;
        END IF;
        candidate := spec.code;
        suffix := 0;
        WHILE EXISTS (SELECT 1 FROM accounts WHERE code = candidate OR id = 'acct-' || candidate) LOOP
            suffix := suffix + 1;
            candidate := spec.code || '-' || suffix;
        END LOOP;
        INSERT INTO accounts (id, code, name, nature, report_group, account_purpose,
                              is_control, manual_posting_allowed, is_system, is_active)
        VALUES ('acct-' || candidate, candidate, spec.name, spec.nature, spec.report_group,
                spec.purpose, FALSE, FALSE, TRUE, TRUE);
    END LOOP;
END;
$$ LANGUAGE plpgsql;
SELECT provision_inventory_posting_accounts();

-- Transit identity is its reserved ID, not a user-owned display code.
DO $$
DECLARE
    candidate TEXT := 'TRANSIT';
    candidate_name TEXT := 'In transit';
    suffix INTEGER := 0;
BEGIN
    LOCK TABLE inventory_locations IN SHARE ROW EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM inventory_locations WHERE id = 'loc_transit') THEN
        WHILE EXISTS (SELECT 1 FROM inventory_locations WHERE code = candidate OR lower(name) = lower(candidate_name)) LOOP
            suffix := suffix + 1;
            candidate := 'TRANSIT-' || suffix;
            candidate_name := 'In transit ' || suffix;
        END LOOP;
        INSERT INTO inventory_locations (id, code, name)
        VALUES ('loc_transit', candidate, candidate_name);
    END IF;
END;
$$;

-- Keep the current-shop guard and forbid TRANSIT as current, even via SQL.
CREATE OR REPLACE FUNCTION require_active_current_location()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.current_location_id = 'loc_transit' THEN
        RAISE EXCEPTION 'in-transit location cannot be the current shop location'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_not_transit';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM inventory_locations
        WHERE id = NEW.current_location_id AND is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'current location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_active';
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.current_location_id IS DISTINCT FROM NEW.current_location_id THEN
        LOCK TABLE stock_cost_events IN SHARE MODE;
        IF EXISTS (SELECT 1 FROM stock_cost_events) THEN
            RAISE EXCEPTION 'current location cannot change after stock history exists'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'shop_settings_location_change_after_stock_history';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Inventory-bearing or in-transit locations cannot be deactivated.
CREATE OR REPLACE FUNCTION protect_stocked_location()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.is_active = FALSE AND OLD.is_active = TRUE THEN
        IF OLD.id = 'loc_transit' THEN
            RAISE EXCEPTION 'in-transit location cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_transit_active';
        END IF;
        IF EXISTS (SELECT 1 FROM stock_cost_events WHERE location_id = OLD.id) THEN
            RAISE EXCEPTION 'location with stock history cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_stocked_active';
        END IF;
        IF EXISTS (SELECT 1 FROM devices WHERE location_id = OLD.id) THEN
            RAISE EXCEPTION 'location holding devices cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_stocked_active';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS inventory_locations_stocked_active ON inventory_locations;
CREATE TRIGGER inventory_locations_stocked_active
BEFORE UPDATE OF is_active ON inventory_locations
FOR EACH ROW EXECUTE FUNCTION protect_stocked_location();

-- Devices gain an explicit in-transit state. It is in-stock (location kept)
-- but never saleable: sale/reservation paths only touch available stock at
-- the current location.
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_status_check;
ALTER TABLE devices ADD CONSTRAINT devices_status_check CHECK (
    status IN (
        'available',
        'return_hold',
        'in_transit',
        'sold',
        'returned_to_supplier',
        'written_off'
    )
);

ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_stock_location_state_valid;
ALTER TABLE devices ADD CONSTRAINT devices_stock_location_state_valid CHECK (
    (
        status IN ('available', 'return_hold', 'in_transit')
        AND location_id IS NOT NULL
        AND location_provenance IS NOT NULL
    ) OR (
        status NOT IN ('available', 'return_hold', 'in_transit')
        AND location_id IS NULL
        AND location_provenance IS NULL
    )
);

ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_location_provenance_valid;
ALTER TABLE devices ADD CONSTRAINT devices_location_provenance_valid CHECK (
    location_provenance IS NULL OR location_provenance IN (
        'legacy_current_shop_backfill',
        'captured_current_shop',
        'inherited_original_event',
        'inherited_device_state',
        'stocktake_posting',
        'standalone_adjustment',
        'transfer_dispatch',
        'transfer_receipt',
        'transfer_return'
    )
);

-- Stock events keep kind 'adjustment' for postings and value-only transfer
-- legs; provenance carries the exact cause.
ALTER TABLE stock_cost_events
    DROP CONSTRAINT IF EXISTS stock_cost_events_location_provenance_valid;
ALTER TABLE stock_cost_events ADD CONSTRAINT stock_cost_events_location_provenance_valid CHECK (
    location_provenance IN (
        'legacy_current_shop_backfill',
        'captured_current_shop',
        'inherited_original_event',
        'inherited_device_state',
        'stocktake_posting',
        'standalone_adjustment',
        'transfer_dispatch',
        'transfer_receipt',
        'transfer_return',
        'transfer_loss'
    )
);

-- Stocktake approval/posting state. status stays 'draft' (existing check
-- untouched); a set posted_document_id marks the posted session.
ALTER TABLE stocktake_sessions
    ADD COLUMN IF NOT EXISTS approval_reason TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS approved_by_user_id TEXT REFERENCES users (id),
    ADD COLUMN IF NOT EXISTS posted_document_id TEXT REFERENCES documents (id),
    ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ;

-- Surplus cost overrides for empty pools, keyed by session + variant.
CREATE TABLE IF NOT EXISTS stocktake_surplus_costs (
    session_id TEXT NOT NULL REFERENCES stocktake_sessions (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    unit_cost NUMERIC(20, 2) NOT NULL CHECK (unit_cost > 0),
    PRIMARY KEY (session_id, variant_id)
);

-- Standalone reasoned adjustments. One header posts one
-- inventory_adjustment document atomically.
CREATE TABLE IF NOT EXISTS inventory_adjustments (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    reason_code TEXT NOT NULL CHECK (
        reason_code IN (
            'count_correction', 'damage', 'loss', 'found_stock', 'other'
        )
    ),
    note TEXT NOT NULL DEFAULT '',
    period_id TEXT NOT NULL REFERENCES accounting_periods (id),
    document_id TEXT REFERENCES documents (id),
    journal_id TEXT REFERENCES journals (id),
    idempotency_key TEXT UNIQUE,
    created_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (note = btrim(note) AND char_length(note) <= 500),
    CHECK (reason_code <> 'other' OR char_length(btrim(note)) >= 1)
);

CREATE TABLE IF NOT EXISTS inventory_adjustment_lines (
    id TEXT PRIMARY KEY,
    adjustment_id TEXT NOT NULL REFERENCES inventory_adjustments (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    quantity_change NUMERIC(20, 4) NOT NULL CHECK (quantity_change <> 0),
    unit_cost NUMERIC(20, 2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
    value_amount NUMERIC(20, 2) NOT NULL,
    CHECK (
        (device_id IS NULL)
        OR (device_id IS NOT NULL AND quantity_change IN (1, -1) AND unit_cost IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_adjustment_lines_unique
    ON inventory_adjustment_lines (adjustment_id, variant_id, COALESCE(device_id, ''));

-- Internal transfers. Value moves source -> TRANSIT -> destination at exact
-- carried source value; received legs are final (new reverse transfer to
-- move stock back). Only transit loss posts GL.
CREATE TABLE IF NOT EXISTS inventory_transfers (
    id TEXT PRIMARY KEY,
    source_location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    dest_location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN (
            'draft', 'dispatched', 'partially_received',
            'received', 'closed', 'cancelled'
        )
    ),
    note TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT UNIQUE,
    created_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    dispatched_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    CHECK (source_location_id <> dest_location_id),
    CHECK (note = btrim(note) AND char_length(note) <= 500)
);

CREATE TABLE IF NOT EXISTS inventory_transfer_lines (
    id TEXT PRIMARY KEY,
    transfer_id TEXT NOT NULL REFERENCES inventory_transfers (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    requested_quantity NUMERIC(20, 4) NOT NULL CHECK (requested_quantity > 0),
    dispatched_quantity NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0),
    received_quantity NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
    returned_quantity NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0),
    lost_quantity NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (lost_quantity >= 0),
    carried_unit_cost NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (carried_unit_cost >= 0),
    carried_value NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (carried_value >= 0),
    received_value NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (received_value >= 0),
    returned_value NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (returned_value >= 0),
    lost_value NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (lost_value >= 0),
    CHECK (
        (device_id IS NULL)
        OR (device_id IS NOT NULL AND requested_quantity = 1)
    ),
    CHECK (dispatched_quantity <= requested_quantity),
    CHECK (received_quantity + returned_quantity + lost_quantity <= dispatched_quantity)
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_transfer_lines_unique
    ON inventory_transfer_lines (transfer_id, variant_id, COALESCE(device_id, ''));

CREATE INDEX IF NOT EXISTS inventory_transfers_status_idx
    ON inventory_transfers (status, updated_at DESC);

-- Idempotency for stock-only transfer legs (dispatch/receive/return post
-- no journal, so the ledger key table cannot replay them).
CREATE TABLE IF NOT EXISTS inventory_transfer_actions (
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    request_key TEXT NOT NULL,
    transfer_id TEXT NOT NULL REFERENCES inventory_transfers (id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_user_id, request_key)
);
