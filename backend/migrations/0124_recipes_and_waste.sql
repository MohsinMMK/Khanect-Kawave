-- Recipes and waste (build step P5 of the restaurant plan, on owner decisions
-- D1 and D3 of 2 December 2026).
--
-- A made-to-order item (0118) may have a recipe: counted ingredients and the
-- quantity of each that one unit uses, in the ingredient's own stock unit.
-- An option choice (0119) may use one counted ingredient too, such as an
-- extra shot using coffee beans. When such a line sells, each ingredient is
-- issued at its moving average cost as a `recipe_use` stock event, and the
-- cost reaches the ledger as cost of sales. No stock goes below zero: a sale
-- takes what free stock there is and the line records any shortfall, because
-- a table's bill is paid after the food is served. Ingredient use is frozen
-- on the sale line (`identity_snapshot.recipe`), so later recipe changes
-- never alter a posted sale. A made-to-order item without a recipe sells as
-- before.
--
-- Stock corrections gain three reasons for stock that leaves without a sale:
-- waste, staff meal and comp (given away). Each only takes stock out.

CREATE TABLE recipe_lines (
    id TEXT PRIMARY KEY CONSTRAINT recipe_lines_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    variant_id TEXT NOT NULL REFERENCES variants (id),
    ingredient_variant_id TEXT NOT NULL REFERENCES variants (id),
    -- How much of the ingredient's stock unit one unit of the item uses.
    quantity NUMERIC(20, 4) NOT NULL
        CONSTRAINT recipe_lines_quantity_valid CHECK (quantity > 0 AND quantity <= 1000000),
    sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT recipe_lines_sort_order_valid CHECK (sort_order >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT recipe_lines_not_itself CHECK (variant_id <> ingredient_variant_id),
    CONSTRAINT recipe_lines_unique UNIQUE (variant_id, ingredient_variant_id)
);

CREATE INDEX recipe_lines_ingredient_idx ON recipe_lines (ingredient_variant_id);

ALTER TABLE option_choices
    ADD COLUMN ingredient_variant_id TEXT REFERENCES variants (id),
    ADD COLUMN ingredient_quantity NUMERIC(20, 4),
    ADD CONSTRAINT option_choices_ingredient_valid CHECK (
        (ingredient_variant_id IS NULL AND ingredient_quantity IS NULL)
        OR (ingredient_variant_id IS NOT NULL
            AND ingredient_quantity > 0 AND ingredient_quantity <= 1000000)
    );

CREATE INDEX option_choices_ingredient_idx
    ON option_choices (ingredient_variant_id) WHERE ingredient_variant_id IS NOT NULL;

-- An ingredient is a counted item kept by quantity; only a made-to-order
-- item has a recipe. Variant rows are read FOR SHARE so a mode switch and a
-- recipe change for the same item run one after the other.
CREATE FUNCTION refuse_invalid_recipe_line() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM variants WHERE id = NEW.variant_id AND stock_mode = 'made_to_order' FOR SHARE
    ) THEN
        RAISE EXCEPTION 'only a made-to-order item has a recipe'
            USING ERRCODE = '23514', CONSTRAINT = 'recipe_lines_item_made_to_order';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM variants
        WHERE id = NEW.ingredient_variant_id
          AND stock_mode = 'counted' AND tracking_mode = 'quantity'
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'an ingredient is a counted item kept by quantity'
            USING ERRCODE = '23514', CONSTRAINT = 'recipe_lines_ingredient_counted';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER recipe_lines_valid
    BEFORE INSERT OR UPDATE ON recipe_lines
    FOR EACH ROW EXECUTE FUNCTION refuse_invalid_recipe_line();

CREATE FUNCTION refuse_invalid_choice_ingredient() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.ingredient_variant_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM variants
        WHERE id = NEW.ingredient_variant_id
          AND stock_mode = 'counted' AND tracking_mode = 'quantity'
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'an ingredient is a counted item kept by quantity'
            USING ERRCODE = '23514', CONSTRAINT = 'option_choices_ingredient_counted';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER option_choices_ingredient_valid
    BEFORE INSERT OR UPDATE OF ingredient_variant_id ON option_choices
    FOR EACH ROW EXECUTE FUNCTION refuse_invalid_choice_ingredient();

-- While a recipe or choice uses an item it stays counted and kept by
-- quantity, and an item with a recipe stays made to order.
CREATE FUNCTION refuse_recipe_mode_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.stock_mode <> 'counted' OR NEW.tracking_mode <> 'quantity')
       AND (OLD.stock_mode IS DISTINCT FROM NEW.stock_mode
            OR OLD.tracking_mode IS DISTINCT FROM NEW.tracking_mode)
       AND (EXISTS (SELECT 1 FROM recipe_lines WHERE ingredient_variant_id = NEW.id)
            OR EXISTS (SELECT 1 FROM option_choices WHERE ingredient_variant_id = NEW.id))
    THEN
        RAISE EXCEPTION 'an item used as an ingredient stays counted'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_ingredient_stays_counted';
    END IF;
    IF NEW.stock_mode <> 'made_to_order'
       AND OLD.stock_mode IS DISTINCT FROM NEW.stock_mode
       AND EXISTS (SELECT 1 FROM recipe_lines WHERE variant_id = NEW.id)
    THEN
        RAISE EXCEPTION 'an item with a recipe stays made to order'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_recipe_stays_made_to_order';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER variants_recipe_mode
    BEFORE UPDATE OF stock_mode, tracking_mode ON variants
    FOR EACH ROW EXECUTE FUNCTION refuse_recipe_mode_change();

-- Ingredient use is its own kind of stock change, so a return of a counted
-- line on the same bill never counts what its recipes used.
ALTER TABLE stock_cost_events
    DROP CONSTRAINT stock_cost_events_event_kind_check,
    ADD CONSTRAINT stock_cost_events_event_kind_check CHECK (
        event_kind IN (
            'receipt', 'sale', 'return_in', 'return_out', 'adjustment', 'opening', 'recipe_use'
        )
    );

ALTER TABLE inventory_adjustments
    DROP CONSTRAINT inventory_adjustments_reason_code_check,
    ADD CONSTRAINT inventory_adjustments_reason_code_check CHECK (
        reason_code IN (
            'count_correction', 'damage', 'loss', 'found_stock', 'other',
            'waste', 'staff_meal', 'comp'
        )
    );
