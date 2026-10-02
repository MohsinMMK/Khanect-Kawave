-- Freeze configured transaction-unit facts on new purchase-order lines. Existing
-- orders remain legacy base-unit history; no historical quantity or value changes.
ALTER TABLE purchase_order_lines
    ADD COLUMN pack_version_id_snapshot TEXT REFERENCES catalog_pack_versions (id),
    ADD COLUMN pack_key_snapshot TEXT,
    ADD COLUMN pack_version_snapshot INTEGER,
    ADD COLUMN pack_name_snapshot TEXT,
    ADD COLUMN pack_symbol_snapshot TEXT,
    ADD COLUMN stock_numerator_snapshot BIGINT,
    ADD COLUMN stock_denominator_snapshot BIGINT,
    ADD COLUMN transaction_quantity_snapshot NUMERIC(20, 4),
    ADD COLUMN transaction_unit_cost_snapshot NUMERIC(20, 2),
    ADD COLUMN stock_precision_class_snapshot TEXT
        CHECK (stock_precision_class_snapshot IN ('whole', 'measured')),
    ADD CONSTRAINT purchase_order_line_pack_snapshot_complete CHECK (
        (pack_version_id_snapshot IS NULL
         AND pack_key_snapshot IS NULL
         AND pack_version_snapshot IS NULL
         AND pack_name_snapshot IS NULL
         AND pack_symbol_snapshot IS NULL
         AND stock_numerator_snapshot IS NULL
         AND stock_denominator_snapshot IS NULL
         AND transaction_quantity_snapshot IS NULL
         AND transaction_unit_cost_snapshot IS NULL)
        OR
        (pack_version_id_snapshot IS NOT NULL
         AND pack_key_snapshot IS NOT NULL
         AND pack_version_snapshot IS NOT NULL
         AND pack_name_snapshot IS NOT NULL
         AND pack_symbol_snapshot IS NOT NULL
         AND stock_numerator_snapshot > 0
         AND stock_denominator_snapshot > 0
         AND transaction_quantity_snapshot > 0
         AND transaction_unit_cost_snapshot >= 0)
    );

-- Receipt quantities remain stock-unit facts. Value is insert-only receipt history
-- allocated from each packed order line's remaining immutable value.
ALTER TABLE purchase_order_receipt_lines
    ADD COLUMN line_amount NUMERIC(20, 2);
