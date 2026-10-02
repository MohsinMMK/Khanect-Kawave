-- Phase 2 catalog-only unit conversion core.
-- Existing variants deliberately remain unconfigured: NULL precision means
-- legacy quantity semantics and no conversion is inferred or backfilled.

ALTER TABLE variants
    ADD COLUMN stock_precision_class TEXT
        CHECK (stock_precision_class IN ('whole', 'measured')),
    ADD COLUMN unit_configuration_version INTEGER NOT NULL DEFAULT 0
        CHECK (unit_configuration_version >= 0),
    ADD CONSTRAINT variants_stock_precision_configuration_check CHECK (
        stock_precision_class IS NULL
        OR (tracking_mode = 'quantity' AND base_unit_id IS NOT NULL)
    );

CREATE TABLE catalog_pack_versions (
    id TEXT PRIMARY KEY,
    pack_key TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    variant_id TEXT NOT NULL REFERENCES variants (id),
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    symbol TEXT NOT NULL CHECK (length(btrim(symbol)) BETWEEN 1 AND 20),
    stock_numerator BIGINT NOT NULL CHECK (stock_numerator > 0),
    stock_denominator BIGINT NOT NULL CHECK (stock_denominator > 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    superseded_by_id TEXT REFERENCES catalog_pack_versions (id),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (pack_key, version),
    CHECK (
        (is_active AND superseded_by_id IS NULL)
        OR NOT is_active
    )
);

CREATE UNIQUE INDEX catalog_pack_versions_one_active
    ON catalog_pack_versions (pack_key) WHERE is_active;
CREATE INDEX catalog_pack_versions_variant_idx
    ON catalog_pack_versions (variant_id, pack_key, version DESC);

CREATE FUNCTION enforce_catalog_pack_variant_configuration()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    variant_tracking_mode TEXT;
    variant_base_unit_id TEXT;
    variant_precision TEXT;
BEGIN
    SELECT tracking_mode, base_unit_id, stock_precision_class
    INTO variant_tracking_mode, variant_base_unit_id, variant_precision
    FROM variants
    WHERE id = NEW.variant_id
    FOR SHARE;

    IF NOT FOUND
       OR variant_tracking_mode <> 'quantity'
       OR variant_base_unit_id IS NULL
       OR variant_precision IS NULL THEN
        RAISE EXCEPTION 'pack versions require an explicitly configured quantity variant'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_configured_quantity_variant';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_pack_versions_variant_guard
BEFORE INSERT ON catalog_pack_versions
FOR EACH ROW EXECUTE FUNCTION enforce_catalog_pack_variant_configuration();

CREATE TABLE catalog_unit_mutations (
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 80),
    operation TEXT NOT NULL CHECK (operation IN ('configure_variant', 'create_pack', 'revise_pack')),
    payload_hash TEXT NOT NULL,
    result_entity_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_user_id, idempotency_key)
);

CREATE FUNCTION protect_catalog_pack_version_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'catalog pack versions are immutable'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_immutable';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.pack_key IS DISTINCT FROM OLD.pack_key
       OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
       OR NEW.name IS DISTINCT FROM OLD.name
       OR NEW.symbol IS DISTINCT FROM OLD.symbol
       OR NEW.stock_numerator IS DISTINCT FROM OLD.stock_numerator
       OR NEW.stock_denominator IS DISTINCT FROM OLD.stock_denominator
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'catalog pack version identity is immutable'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_immutable';
    END IF;

    IF OLD.is_active = FALSE AND NEW.is_active = TRUE
       AND (
           NEW.superseded_by_id IS NOT NULL
           OR NOT EXISTS (
               SELECT 1 FROM catalog_pack_versions predecessor
               WHERE predecessor.superseded_by_id = NEW.id
                 AND predecessor.is_active = FALSE
           )
       ) THEN
        RAISE EXCEPTION 'superseded catalog pack versions cannot be reactivated'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_no_reactivation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_pack_versions_immutable_guard
BEFORE UPDATE OR DELETE ON catalog_pack_versions
FOR EACH ROW EXECUTE FUNCTION protect_catalog_pack_version_identity();

-- Preserve every lock added by migrations 0016, 0022, and 0025 while adding
-- precision-class history protection. Posting tables remain unchanged.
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
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
       AND (EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = OLD.id)
            OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = OLD.id)
            OR EXISTS (SELECT 1 FROM catalog_pack_versions WHERE variant_id = OLD.id)) THEN
        RAISE EXCEPTION 'catalog quantity semantics cannot change after quantity history exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_base_unit_history_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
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
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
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

DROP TRIGGER variants_base_unit_assignment_guard ON variants;
CREATE TRIGGER variants_base_unit_assignment_guard
BEFORE INSERT OR UPDATE OF base_unit_id, tracking_mode, required_identifier_kind, stock_precision_class ON variants
FOR EACH ROW EXECUTE FUNCTION enforce_variant_base_unit_assignment();
