-- Keep absent expiry distinct from every accepted date, including 9999-12-31.
-- Separate partial indexes avoid a sentinel and support pre-PostgreSQL-15 servers.
DROP INDEX inventory_lots_identity_unique;
CREATE UNIQUE INDEX inventory_lots_identity_unique
    ON inventory_lots (variant_id, COALESCE(supplier_id, ''), lower(supplier_lot_code), expiry_date)
    WHERE expiry_date IS NOT NULL;
CREATE UNIQUE INDEX inventory_lots_identity_no_expiry_unique
    ON inventory_lots (variant_id, COALESCE(supplier_id, ''), lower(supplier_lot_code))
    WHERE expiry_date IS NULL;
