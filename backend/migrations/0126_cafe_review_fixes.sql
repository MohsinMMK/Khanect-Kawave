-- Café review fixes (3 December 2026).
--
-- 1. Kitchen ticket quantities are item quantities, not money. 0121 typed
--    them NUMERIC(20, 3), which align_money_columns() (0092) retypes to the
--    shop's money places, so a whole-currency shop would round half a
--    portion. They take the four places every other quantity has, which
--    align_money_columns() leaves alone.
ALTER TABLE kitchen_ticket_lines ALTER COLUMN quantity TYPE NUMERIC(20, 4);

-- 2. Only a choice that can still be sold keeps its ingredient counted. A
--    removed choice, or a choice of a removed group, never sells again
--    (sales resolve active choices of active groups only), so it no longer
--    holds the ingredient's stock mode.
CREATE OR REPLACE FUNCTION refuse_recipe_mode_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.stock_mode <> 'counted' OR NEW.tracking_mode <> 'quantity')
       AND (OLD.stock_mode IS DISTINCT FROM NEW.stock_mode
            OR OLD.tracking_mode IS DISTINCT FROM NEW.tracking_mode)
       AND (EXISTS (SELECT 1 FROM recipe_lines WHERE ingredient_variant_id = NEW.id)
            OR EXISTS (
                SELECT 1 FROM option_choices c
                JOIN option_groups g ON g.id = c.group_id
                WHERE c.ingredient_variant_id = NEW.id AND c.is_active AND g.is_active
            ))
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

-- 3. A delivery channel is turned off, never deleted (0125).
CREATE FUNCTION refuse_sales_channel_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'a delivery channel is turned off, never deleted' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER sales_channels_never_deleted
    BEFORE DELETE ON sales_channels
    FOR EACH ROW EXECUTE FUNCTION refuse_sales_channel_delete();
CREATE TRIGGER sales_channels_no_truncate
    BEFORE TRUNCATE ON sales_channels
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_sales_channel_delete();
