-- Non-reserving held carts, quotations, and accepted sales orders.
-- Draft/quote/order transitions never post stock, GL, revenue, receivables,
-- settlements, or documents. Only a fulfillment calls the existing sale path.

CREATE SEQUENCE sales_work_number_seq;

CREATE TABLE sales_work_items (
    id TEXT PRIMARY KEY,
    work_number TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('held_cart', 'quotation', 'sales_order')),
    status TEXT NOT NULL CHECK (
        status IN ('draft', 'issued', 'accepted', 'partially_fulfilled', 'fulfilled', 'cancelled')
    ),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    party_id TEXT REFERENCES parties (id),
    memo TEXT NOT NULL DEFAULT '',
    warranty_policy_id TEXT REFERENCES warranty_policies (id),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    issued_by_user_id TEXT REFERENCES users (id),
    accepted_by_user_id TEXT REFERENCES users (id),
    cancelled_by_user_id TEXT REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    issued_at TIMESTAMPTZ,
    accepted_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    UNIQUE (created_by_user_id, idempotency_key),
    CHECK (kind <> 'held_cart' OR status IN ('draft', 'cancelled')),
    CHECK (status <> 'issued' OR kind = 'quotation'),
    CHECK (status NOT IN ('accepted', 'partially_fulfilled', 'fulfilled') OR kind = 'sales_order')
);

CREATE TABLE sales_work_lines (
    id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items (id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL CHECK (line_no > 0),
    kind TEXT NOT NULL CHECK (kind IN ('device', 'accessory', 'service')),
    device_id TEXT REFERENCES devices (id),
    variant_id TEXT REFERENCES variants (id),
    service_id TEXT REFERENCES services (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0 AND scale(quantity) <= 4),
    unit_price NUMERIC(20, 2) NOT NULL CHECK (unit_price > 0 AND scale(unit_price) <= 2),
    product_name_snapshot TEXT,
    item_name_snapshot TEXT NOT NULL,
    sku_snapshot TEXT,
    tracking_mode_snapshot TEXT,
    required_identifier_kind_snapshot TEXT,
    base_unit_id_snapshot TEXT REFERENCES catalog_base_units (id),
    base_unit_symbol_snapshot TEXT,
    identity_snapshot JSONB NOT NULL,
    pricing_snapshot JSONB NOT NULL,
    UNIQUE (work_item_id, line_no),
    CHECK (
        (kind = 'device' AND device_id IS NOT NULL AND variant_id IS NOT NULL AND service_id IS NULL AND quantity = 1)
        OR (kind = 'accessory' AND device_id IS NULL AND variant_id IS NOT NULL AND service_id IS NULL)
        OR (kind = 'service' AND device_id IS NULL AND variant_id IS NULL AND service_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX sales_work_lines_device_unique
    ON sales_work_lines (work_item_id, device_id) WHERE device_id IS NOT NULL;
CREATE UNIQUE INDEX sales_work_lines_variant_unique
    ON sales_work_lines (work_item_id, variant_id) WHERE kind = 'accessory';
CREATE UNIQUE INDEX sales_work_lines_service_unique
    ON sales_work_lines (work_item_id, service_id) WHERE service_id IS NOT NULL;

CREATE TABLE sales_work_fulfillments (
    id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items (id),
    sale_document_id TEXT NOT NULL UNIQUE REFERENCES documents (id),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (created_by_user_id, idempotency_key)
);

CREATE TABLE sales_work_fulfillment_lines (
    id TEXT PRIMARY KEY,
    fulfillment_id TEXT NOT NULL REFERENCES sales_work_fulfillments (id),
    work_line_id TEXT NOT NULL REFERENCES sales_work_lines (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0 AND scale(quantity) <= 4),
    UNIQUE (fulfillment_id, work_line_id)
);

CREATE INDEX sales_work_items_status_idx ON sales_work_items (status, updated_at DESC);
CREATE INDEX sales_work_lines_item_idx ON sales_work_lines (work_item_id, line_no);
CREATE INDEX sales_work_fulfillments_item_idx ON sales_work_fulfillments (work_item_id, created_at);

CREATE FUNCTION protect_sales_work_line_snapshots()
RETURNS TRIGGER AS $$
DECLARE
    parent_status TEXT;
BEGIN
    SELECT status INTO parent_status
    FROM sales_work_items
    WHERE id = COALESCE(NEW.work_item_id, OLD.work_item_id)
    FOR KEY SHARE;
    IF parent_status <> 'draft' THEN
        RAISE EXCEPTION 'sales work lines are immutable after draft'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'sales_work_lines_non_draft_immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sales_work_lines_non_draft_immutable
BEFORE INSERT OR UPDATE OR DELETE ON sales_work_lines
FOR EACH ROW EXECUTE FUNCTION protect_sales_work_line_snapshots();

-- Extend the existing catalog semantic guard. Accepted, non-reserving orders
-- protect only the meaning of an outstanding quantity line, not its stock.
CREATE OR REPLACE FUNCTION enforce_variant_base_unit_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    unit_active BOOLEAN;
BEGIN
    IF NEW.base_unit_id IS NOT NULL THEN
        SELECT is_active INTO unit_active
        FROM catalog_base_units
        WHERE id = NEW.base_unit_id
        FOR SHARE;

        IF NOT FOUND OR NOT unit_active THEN
            RAISE EXCEPTION 'base unit must exist and be active'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'variants_base_unit_active_check';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode)
       AND (EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = OLD.id)
            OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = OLD.id)) THEN
        RAISE EXCEPTION 'base unit cannot change after quantity history exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_base_unit_history_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind)
       AND EXISTS (
           SELECT 1 FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
           WHERE pol.variant_id = OLD.id AND po.status = 'confirmed'
             AND COALESCE((SELECT SUM(porl.quantity)
                           FROM purchase_order_receipt_lines porl
                           WHERE porl.purchase_order_line_id = pol.id), 0) < pol.quantity
       ) THEN
        RAISE EXCEPTION 'receiving semantics cannot change while a confirmed purchase order is outstanding'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_purchase_order_receiving_semantics_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind)
       AND EXISTS (
           SELECT 1 FROM sales_work_lines swl
           JOIN sales_work_items swi ON swi.id = swl.work_item_id
           WHERE swl.variant_id = OLD.id
             AND swi.status IN ('accepted', 'partially_fulfilled')
             AND COALESCE((SELECT SUM(swfl.quantity)
                           FROM sales_work_fulfillment_lines swfl
                           WHERE swfl.work_line_id = swl.id), 0) < swl.quantity
       ) THEN
        RAISE EXCEPTION 'sale fulfillment semantics cannot change while an accepted sales order is outstanding'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_sales_order_fulfillment_semantics_lock';
    END IF;

    RETURN NEW;
END;
$$;
