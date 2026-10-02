-- Reusable base-unit metadata only. No conversion ratios or quantity rewrites.
-- Existing variants remain NULL so historical quantities keep their original,
-- unrecorded unit meaning.

CREATE TABLE catalog_base_units (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    symbol TEXT NOT NULL CHECK (length(btrim(symbol)) BETWEEN 1 AND 20),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX catalog_base_units_name_unique
    ON catalog_base_units (lower(name));
CREATE UNIQUE INDEX catalog_base_units_symbol_unique
    ON catalog_base_units (lower(symbol));

ALTER TABLE variants
    ADD COLUMN base_unit_id TEXT REFERENCES catalog_base_units (id);

ALTER TABLE variants
    ADD CONSTRAINT variants_base_unit_tracking_check CHECK (
        base_unit_id IS NULL OR tracking_mode = 'quantity'
    );

CREATE INDEX variants_base_unit_idx ON variants (base_unit_id);

-- Serialize unit assignment with stock/document history creation so an API
-- race cannot change the meaning of quantities already being posted.
CREATE FUNCTION enforce_variant_base_unit_assignment()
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

    RETURN NEW;
END;
$$;

CREATE TRIGGER variants_base_unit_assignment_guard
BEFORE INSERT OR UPDATE OF base_unit_id, tracking_mode ON variants
FOR EACH ROW EXECUTE FUNCTION enforce_variant_base_unit_assignment();

CREATE FUNCTION lock_variant_for_quantity_history()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.variant_id IS NOT NULL THEN
        PERFORM 1 FROM variants WHERE id = NEW.variant_id FOR SHARE;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER document_lines_variant_history_lock
BEFORE INSERT OR UPDATE OF variant_id ON document_lines
FOR EACH ROW EXECUTE FUNCTION lock_variant_for_quantity_history();

CREATE TRIGGER stock_cost_events_variant_history_lock
BEFORE INSERT OR UPDATE OF variant_id ON stock_cost_events
FOR EACH ROW EXECUTE FUNCTION lock_variant_for_quantity_history();

CREATE FUNCTION enforce_referenced_base_unit_active()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.is_active AND NOT NEW.is_active
       AND EXISTS (SELECT 1 FROM variants WHERE base_unit_id = OLD.id) THEN
        RAISE EXCEPTION 'referenced base unit cannot be deactivated'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_base_units_referenced_active';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_base_units_active_guard
BEFORE UPDATE OF is_active ON catalog_base_units
FOR EACH ROW EXECUTE FUNCTION enforce_referenced_base_unit_active();
