-- Preserve the catalog semantics that give confirmed ordered quantities their
-- meaning. Harmless identity-label edits remain allowed, while unit, tracking,
-- and required-identifier changes are serialized with confirmation/receiving.

ALTER TABLE purchase_order_lines
    ADD COLUMN base_unit_id_snapshot TEXT REFERENCES catalog_base_units (id);

-- Confirmed lines created before this migration recorded only the unit symbol.
-- Recover the stable unit id only when that historical symbol still resolves
-- uniquely. Receipt validation retains an explicit symbol fallback for an
-- unmatched legacy snapshot and rejects unverifiable drift.
--
-- PostgreSQL migrations are transactional. Temporarily removing this trigger
-- permits only the metadata-only UPDATE below; any later migration failure
-- rolls the trigger removal and backfill back together.
DROP TRIGGER purchase_order_lines_confirmed_immutable ON purchase_order_lines;

UPDATE purchase_order_lines pol
SET base_unit_id_snapshot = u.id
FROM catalog_base_units u
WHERE pol.tracking_mode_snapshot = 'quantity'
  AND pol.base_unit_symbol_snapshot IS NOT NULL
  AND lower(u.symbol) = lower(pol.base_unit_symbol_snapshot);

CREATE TRIGGER purchase_order_lines_confirmed_immutable
BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
FOR EACH ROW EXECUTE FUNCTION protect_purchase_order_line_snapshots();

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
       AND (
           NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
           OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
       )
       AND (
           EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = OLD.id)
           OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = OLD.id)
       ) THEN
        RAISE EXCEPTION 'base unit cannot change after quantity history exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_base_unit_history_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (
           NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
           OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
           OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind
       )
       AND EXISTS (
           SELECT 1
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
           WHERE pol.variant_id = OLD.id
             AND po.status = 'confirmed'
             AND COALESCE((
                 SELECT SUM(porl.quantity)
                 FROM purchase_order_receipt_lines porl
                 WHERE porl.purchase_order_line_id = pol.id
             ), 0) < pol.quantity
       ) THEN
        RAISE EXCEPTION 'receiving semantics cannot change while a confirmed purchase order is outstanding'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_purchase_order_receiving_semantics_lock';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER variants_base_unit_assignment_guard ON variants;

CREATE TRIGGER variants_base_unit_assignment_guard
BEFORE INSERT OR UPDATE OF base_unit_id, tracking_mode, required_identifier_kind ON variants
FOR EACH ROW EXECUTE FUNCTION enforce_variant_base_unit_assignment();
