-- Explicit replenishment thresholds for quantity-tracked variants. Suggestions
-- remain derived from authoritative stock and confirmed purchase-order history.

CREATE TABLE variant_reorder_policies (
    variant_id TEXT PRIMARY KEY REFERENCES variants (id) ON DELETE CASCADE,
    reorder_point NUMERIC(20, 4) NOT NULL
        CHECK (reorder_point >= 0 AND scale(reorder_point) <= 4),
    target_quantity NUMERIC(20, 4) NOT NULL
        CHECK (target_quantity >= 0 AND scale(target_quantity) <= 4),
    preferred_supplier_id TEXT REFERENCES parties (id),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (target_quantity >= reorder_point)
);

CREATE INDEX variant_reorder_policies_supplier_idx
    ON variant_reorder_policies (preferred_supplier_id);

CREATE FUNCTION protect_reorder_policy_semantics()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF (
        NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
        OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
    ) AND EXISTS (
        SELECT 1 FROM variant_reorder_policies WHERE variant_id = OLD.id
    ) THEN
        RAISE EXCEPTION 'reorder policy semantics cannot change while the policy exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_reorder_policy_semantics_lock';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER variants_reorder_policy_semantics_guard
BEFORE UPDATE OF base_unit_id, tracking_mode ON variants
FOR EACH ROW EXECUTE FUNCTION protect_reorder_policy_semantics();
