-- Non-posting supplier purchase orders. These records never create stock,
-- journals, liabilities, settlements, or posted documents.

CREATE SEQUENCE purchase_order_number_seq;

CREATE TABLE purchase_orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    supplier_id TEXT NOT NULL REFERENCES parties (id),
    status TEXT NOT NULL CHECK (status IN ('draft', 'confirmed', 'cancelled')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    memo TEXT NOT NULL DEFAULT '',
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    confirmed_by_user_id TEXT REFERENCES users (id),
    cancelled_by_user_id TEXT REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    confirmed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    UNIQUE (created_by_user_id, idempotency_key),
    CHECK ((status = 'draft') = (confirmed_at IS NULL AND cancelled_at IS NULL)),
    CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL AND cancelled_at IS NULL)
        OR status <> 'confirmed'),
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)
        OR status <> 'cancelled')
);

CREATE TABLE purchase_order_lines (
    id TEXT PRIMARY KEY,
    purchase_order_id TEXT NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL CHECK (line_no > 0),
    variant_id TEXT NOT NULL REFERENCES variants (id),
    product_name_snapshot TEXT NOT NULL,
    variant_name_snapshot TEXT NOT NULL,
    sku_snapshot TEXT NOT NULL,
    tracking_mode_snapshot TEXT NOT NULL CHECK (tracking_mode_snapshot IN ('serialized', 'quantity')),
    base_unit_symbol_snapshot TEXT,
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0 AND scale(quantity) <= 4),
    unit_cost NUMERIC(20, 2) NOT NULL CHECK (unit_cost > 0 AND scale(unit_cost) <= 2),
    line_amount NUMERIC(20, 2) NOT NULL CHECK (line_amount > 0),
    UNIQUE (purchase_order_id, line_no),
    UNIQUE (purchase_order_id, variant_id),
    CHECK (tracking_mode_snapshot <> 'serialized' OR quantity = trunc(quantity))
);

CREATE INDEX purchase_orders_supplier_status_idx
    ON purchase_orders (supplier_id, status, updated_at DESC);
CREATE INDEX purchase_order_lines_order_idx
    ON purchase_order_lines (purchase_order_id, line_no);

-- Confirmed and cancelled orders are historical commercial intent. Keep their
-- line snapshots immutable even if a caller bypasses the supported domain API.
CREATE FUNCTION protect_purchase_order_line_snapshots()
RETURNS TRIGGER AS $$
DECLARE
    old_parent_status TEXT;
    new_parent_status TEXT;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        SELECT status INTO old_parent_status
        FROM purchase_orders
        WHERE id = OLD.purchase_order_id
        FOR KEY SHARE;
        IF old_parent_status <> 'draft' THEN
            RAISE EXCEPTION 'purchase order lines are immutable after confirmation'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'purchase_order_lines_confirmed_immutable';
        END IF;
    END IF;

    IF TG_OP <> 'DELETE' THEN
        SELECT status INTO new_parent_status
        FROM purchase_orders
        WHERE id = NEW.purchase_order_id
        FOR KEY SHARE;
        IF new_parent_status <> 'draft' THEN
            RAISE EXCEPTION 'purchase order lines are immutable after confirmation'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'purchase_order_lines_confirmed_immutable';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER purchase_order_lines_confirmed_immutable
BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
FOR EACH ROW EXECUTE FUNCTION protect_purchase_order_line_snapshots();
