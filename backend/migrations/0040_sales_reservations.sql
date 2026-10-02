-- Phase 6 reservations (R1=A, R2=A): optional explicit owner/accountant
-- holds on accepted sales orders. Holds are stock-availability facts only:
-- no GL, revenue, receivable, settlement, document, or stock-cost event.
-- ATP = physical available at a location minus active unexpired holds.
-- Transit stock is never reservable (holds always name a selectable
-- location; TRANSIT cannot be selected).

CREATE TABLE sales_order_reservations (
    id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items (id),
    work_line_id TEXT NOT NULL REFERENCES sales_work_lines (id),
    variant_id TEXT REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0 AND scale(quantity) <= 4),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'consumed', 'released', 'expired')),
    expires_at TIMESTAMPTZ,
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    released_by_user_id TEXT REFERENCES users (id),
    release_reason TEXT NOT NULL DEFAULT '',
    released_at TIMESTAMPTZ,
    consumed_fulfillment_id TEXT REFERENCES sales_work_fulfillments (id),
    consumed_at TIMESTAMPTZ,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (created_by_user_id, idempotency_key),
    CHECK (
        (device_id IS NOT NULL AND variant_id IS NOT NULL AND quantity = 1)
        OR (device_id IS NULL AND variant_id IS NOT NULL)
    ),
    CHECK (status <> 'active' OR released_at IS NULL),
    CHECK (status IN ('released', 'expired') OR released_by_user_id IS NULL OR status = 'released')
);

CREATE INDEX sales_order_reservations_work_idx
    ON sales_order_reservations (work_item_id, status);
CREATE INDEX sales_order_reservations_line_idx
    ON sales_order_reservations (work_line_id, status);
CREATE INDEX sales_order_reservations_variant_location_idx
    ON sales_order_reservations (variant_id, location_id, status);
CREATE UNIQUE INDEX sales_order_reservations_device_active_unique
    ON sales_order_reservations (device_id)
    WHERE device_id IS NOT NULL AND status = 'active';
CREATE INDEX sales_order_reservations_expiry_idx
    ON sales_order_reservations (status, expires_at)
    WHERE status = 'active' AND expires_at IS NOT NULL;
