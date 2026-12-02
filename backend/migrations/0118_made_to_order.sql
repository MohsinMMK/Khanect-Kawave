-- Made-to-order items (owner decision D1 of 2 December 2026): a café size
-- such as a Latte is made when it sells, so it has no counted stock. Its
-- sale posts revenue only: no stock event, no lot use, no hold and no
-- inventory or cost-of-sales journal line. The item's reference cost (0100)
-- is its standard cost: a made-to-order sale line records it as the line's
-- unit cost for margin reports only, it never reaches the ledger, and an
-- item without one costs zero. Each sale line freezes the mode in its
-- identity snapshot (`made_to_order: true`), so a return of that line puts
-- nothing back in stock whatever the item's mode is later. Recipes that use
-- up counted ingredients come later on this same mode.

ALTER TABLE variants
    ADD COLUMN stock_mode TEXT NOT NULL DEFAULT 'counted'
        CONSTRAINT variants_stock_mode_valid
            CHECK (stock_mode IN ('counted', 'made_to_order')),
    ADD CONSTRAINT variants_made_to_order_quantity
        CHECK (stock_mode = 'counted' OR tracking_mode = 'quantity');

-- A made-to-order item never holds stock: no stock event, lot or hold may
-- name it. The variant row is always read FOR SHARE, whatever its mode, so a
-- mode change and a stock posting for the same item run one after the other:
-- the switch below then sees the committed stock, or this check sees the new
-- mode.
CREATE FUNCTION refuse_made_to_order_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    current_mode TEXT;
BEGIN
    IF NEW.variant_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT stock_mode INTO current_mode
    FROM variants
    WHERE id = NEW.variant_id
    FOR SHARE;
    IF current_mode = 'made_to_order' THEN
        RAISE EXCEPTION 'made-to-order items hold no stock'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_made_to_order_no_stock';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER stock_cost_events_made_to_order
    BEFORE INSERT ON stock_cost_events
    FOR EACH ROW EXECUTE FUNCTION refuse_made_to_order_stock();

CREATE TRIGGER inventory_lots_made_to_order
    BEFORE INSERT ON inventory_lots
    FOR EACH ROW EXECUTE FUNCTION refuse_made_to_order_stock();

CREATE TRIGGER inventory_lot_events_made_to_order
    BEFORE INSERT ON inventory_lot_events
    FOR EACH ROW EXECUTE FUNCTION refuse_made_to_order_stock();

CREATE TRIGGER sales_order_reservations_made_to_order
    BEFORE INSERT ON sales_order_reservations
    FOR EACH ROW EXECUTE FUNCTION refuse_made_to_order_stock();

-- Lot tracking counts batches, so a made-to-order item cannot turn it on.
CREATE TRIGGER variant_lot_settings_made_to_order
    BEFORE INSERT OR UPDATE OF lot_tracking ON variant_lot_settings
    FOR EACH ROW WHEN (NEW.lot_tracking)
    EXECUTE FUNCTION refuse_made_to_order_stock();

-- An item becomes made to order only with nothing counted against it: no
-- quantity or value left at any place, no active hold and no lot tracking.
-- Its stock history stays; only what is left must be zero.
CREATE FUNCTION refuse_made_to_order_with_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.stock_mode = 'made_to_order'
       AND OLD.stock_mode IS DISTINCT FROM NEW.stock_mode THEN
        IF EXISTS (
            SELECT 1 FROM stock_cost_events
            WHERE variant_id = NEW.id
            GROUP BY location_id
            HAVING SUM(quantity) <> 0 OR SUM(value_amount) <> 0
        ) OR EXISTS (
            SELECT 1 FROM sales_order_reservations
            WHERE variant_id = NEW.id AND status = 'active'
        ) OR EXISTS (
            SELECT 1 FROM variant_lot_settings
            WHERE variant_id = NEW.id AND lot_tracking
        ) THEN
            RAISE EXCEPTION 'an item with stock cannot become made to order'
                USING ERRCODE = '23514', CONSTRAINT = 'variants_made_to_order_without_stock';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER variants_made_to_order_without_stock
    BEFORE UPDATE OF stock_mode ON variants
    FOR EACH ROW EXECUTE FUNCTION refuse_made_to_order_with_stock();
