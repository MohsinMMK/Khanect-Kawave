-- Phase 4 foundation: durable shop locations without inventing historical
-- per-location stock allocations. Stock remains in the explicit current shop
-- context until atomic movement routing is delivered.

CREATE TABLE inventory_locations (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    updated_by_user_id TEXT REFERENCES users (id),
    CONSTRAINT inventory_locations_code_format CHECK (
        code = upper(btrim(code))
        AND code ~ '^[A-Z0-9][A-Z0-9-]{1,23}$'
    ),
    CONSTRAINT inventory_locations_name_format CHECK (
        name = btrim(name) AND char_length(name) BETWEEN 1 AND 120
    )
);

CREATE UNIQUE INDEX inventory_locations_code_unique
    ON inventory_locations (lower(code));
CREATE UNIQUE INDEX inventory_locations_name_unique
    ON inventory_locations (lower(name));

INSERT INTO inventory_locations (id, code, name)
VALUES ('loc_current_shop', 'MAIN', 'Current shop');

ALTER TABLE shop_settings
    ADD COLUMN current_location_id TEXT NOT NULL DEFAULT 'loc_current_shop'
        REFERENCES inventory_locations (id);

CREATE OR REPLACE FUNCTION require_active_current_location()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM inventory_locations
        WHERE id = NEW.current_location_id AND is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'current location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_active';
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.current_location_id IS DISTINCT FROM NEW.current_location_id THEN
        -- Serialize even direct SQL changes with every stock event insert.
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

CREATE TRIGGER shop_settings_current_location_active
BEFORE INSERT OR UPDATE OF current_location_id ON shop_settings
FOR EACH ROW EXECUTE FUNCTION require_active_current_location();

CREATE OR REPLACE FUNCTION protect_current_location()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.is_active = TRUE AND NEW.is_active = FALSE AND EXISTS (
        SELECT 1 FROM shop_settings WHERE current_location_id = OLD.id
    ) THEN
        RAISE EXCEPTION 'current location cannot be inactive'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'inventory_locations_current_active';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER inventory_locations_current_active
BEFORE UPDATE OF is_active ON inventory_locations
FOR EACH ROW EXECUTE FUNCTION protect_current_location();
