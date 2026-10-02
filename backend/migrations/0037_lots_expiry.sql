-- Phase 4 lots + expiry (L1=A, L2=A).
-- Opt-in per quantity variant. Financial costing stays location-average in
-- stock_cost_events; this layer tracks physical lot identity only.
-- Legacy stock stays unattributed (lot_id NULL) and is never fabricated.

CREATE TABLE IF NOT EXISTS variant_lot_settings (
    variant_id TEXT PRIMARY KEY REFERENCES variants (id),
    lot_tracking BOOLEAN NOT NULL DEFAULT FALSE,
    expiry_tracking BOOLEAN NOT NULL DEFAULT FALSE,
    alert_window_days INTEGER NOT NULL DEFAULT 30 CHECK (alert_window_days BETWEEN 0 AND 365),
    updated_by_user_id TEXT REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (lot_tracking OR NOT expiry_tracking)
);

CREATE TABLE IF NOT EXISTS inventory_lots (
    id TEXT PRIMARY KEY,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    supplier_id TEXT REFERENCES parties (id),
    supplier_lot_code TEXT NOT NULL,
    expiry_date DATE,
    created_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (supplier_lot_code = btrim(supplier_lot_code) AND char_length(supplier_lot_code) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_lots_identity_unique
    ON inventory_lots (variant_id, COALESCE(supplier_id, ''), lower(supplier_lot_code), COALESCE(expiry_date, DATE '9999-12-31'));

-- Physical lot movements. lot_id NULL = legacy-unattributed / quarantine-pending
-- physical stock. Quantity conservation is enforced by application logic;
-- financial value stays in stock_cost_events.
CREATE TABLE IF NOT EXISTS inventory_lot_events (
    id TEXT PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    variant_id TEXT NOT NULL REFERENCES variants (id),
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    lot_id TEXT REFERENCES inventory_lots (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity <> 0),
    event_kind TEXT NOT NULL,
    document_id TEXT REFERENCES documents (id),
    transfer_id TEXT REFERENCES inventory_transfers (id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS inventory_lot_events_balance_idx
    ON inventory_lot_events (variant_id, location_id, COALESCE(lot_id, 'legacy'));

CREATE INDEX IF NOT EXISTS inventory_lot_events_lot_idx
    ON inventory_lot_events (lot_id, occurred_at);

-- Which lots a posted document consumed/created (for returns inheriting
-- original issue identity). lot_id NULL = legacy portion.
CREATE TABLE IF NOT EXISTS document_lot_allocations (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    lot_id TEXT REFERENCES inventory_lots (id),
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity <> 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS document_lot_allocations_unique
    ON document_lot_allocations (document_id, variant_id, COALESCE(lot_id, 'legacy'), location_id);

-- Audited legacy -> real-lot attribution. No aggregate stock/value change.
CREATE TABLE IF NOT EXISTS inventory_lot_attributions (
    id TEXT PRIMARY KEY,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    to_lot_id TEXT NOT NULL REFERENCES inventory_lots (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0),
    reason TEXT NOT NULL DEFAULT '',
    created_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (reason = btrim(reason) AND char_length(reason) <= 500)
);

ALTER TABLE shop_settings ADD COLUMN IF NOT EXISTS expiry_alert_window_days INTEGER NOT NULL DEFAULT 30 CHECK (expiry_alert_window_days BETWEEN 0 AND 365);
