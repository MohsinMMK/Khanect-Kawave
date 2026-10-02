-- Optional supplier-issued reference captured on the non-posting purchase
-- order. References are deliberately not unique: supplier numbering policies
-- are external and may overlap or be reused.

ALTER TABLE purchase_orders
    ADD COLUMN supplier_reference TEXT NOT NULL DEFAULT ''
    CHECK (length(btrim(supplier_reference)) <= 200);
