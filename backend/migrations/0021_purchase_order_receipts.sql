-- Posted partial receipts for confirmed supplier purchase orders.
-- Quantities are linked to immutable order lines and the normal purchase
-- document so progress, stock, and accounting share one history.

ALTER TABLE purchase_order_lines
    ADD COLUMN required_identifier_kind_snapshot TEXT
    CHECK (required_identifier_kind_snapshot IN ('imei', 'serial'));

UPDATE purchase_order_lines pol
SET required_identifier_kind_snapshot = v.required_identifier_kind
FROM variants v
WHERE v.id = pol.variant_id
  AND pol.tracking_mode_snapshot = 'serialized';

CREATE TABLE purchase_order_receipts (
    id TEXT PRIMARY KEY,
    purchase_order_id TEXT NOT NULL REFERENCES purchase_orders (id),
    purchase_document_id TEXT NOT NULL UNIQUE REFERENCES documents (id),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (created_by_user_id, idempotency_key)
);

CREATE TABLE purchase_order_receipt_lines (
    id TEXT PRIMARY KEY,
    receipt_id TEXT NOT NULL REFERENCES purchase_order_receipts (id),
    purchase_order_line_id TEXT NOT NULL REFERENCES purchase_order_lines (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0 AND scale(quantity) <= 4),
    UNIQUE (receipt_id, purchase_order_line_id)
);

CREATE INDEX purchase_order_receipts_order_idx
    ON purchase_order_receipts (purchase_order_id, created_at, id);
CREATE INDEX purchase_order_receipt_lines_order_line_idx
    ON purchase_order_receipt_lines (purchase_order_line_id);

CREATE FUNCTION forbid_purchase_order_receipt_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'posted purchase-order receipts are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER purchase_order_receipts_no_update_delete
BEFORE UPDATE OR DELETE ON purchase_order_receipts
FOR EACH ROW EXECUTE FUNCTION forbid_purchase_order_receipt_mutation();

CREATE TRIGGER purchase_order_receipt_lines_no_update_delete
BEFORE UPDATE OR DELETE ON purchase_order_receipt_lines
FOR EACH ROW EXECUTE FUNCTION forbid_purchase_order_receipt_mutation();
