-- Serialize every current-location selection and location activation change
-- before either statement acquires row locks. The row-level checks then take
-- locking reads so a waiter observes the transaction that ran before it.

CREATE OR REPLACE FUNCTION serialize_inventory_location_state()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(740017);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER shop_settings_location_serialization
BEFORE UPDATE OF current_location_id ON shop_settings
FOR EACH STATEMENT EXECUTE FUNCTION serialize_inventory_location_state();

CREATE TRIGGER inventory_locations_active_serialization
BEFORE UPDATE OF is_active ON inventory_locations
FOR EACH STATEMENT EXECUTE FUNCTION serialize_inventory_location_state();

CREATE OR REPLACE FUNCTION require_active_current_location()
RETURNS TRIGGER AS $$
DECLARE
    target_is_active BOOLEAN;
BEGIN
    SELECT is_active INTO target_is_active
    FROM inventory_locations
    WHERE id = NEW.current_location_id
    FOR KEY SHARE;

    IF target_is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'current location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_active';
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.current_location_id IS DISTINCT FROM NEW.current_location_id THEN
        LOCK TABLE stock_cost_events IN SHARE MODE;
        IF EXISTS (SELECT 1 FROM stock_cost_events) THEN
            RAISE EXCEPTION 'current location cannot change after stock history exists'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'shop_settings_location_change_after_stock_history';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION protect_current_location()
RETURNS TRIGGER AS $$
DECLARE
    selected_location_id TEXT;
BEGIN
    IF OLD.is_active = TRUE AND NEW.is_active = FALSE THEN
        SELECT current_location_id INTO selected_location_id
        FROM shop_settings
        WHERE id = 1
        FOR KEY SHARE;

        IF selected_location_id = OLD.id THEN
            RAISE EXCEPTION 'current location cannot be inactive'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_current_active';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
