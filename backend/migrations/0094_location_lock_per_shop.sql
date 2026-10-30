-- Scope the location-state lock to one business (REV-2). Migrations 0018 and
-- 0019 took the database-wide advisory key 740017 on every stock event row
-- and device location write, so stock postings from every shop queued on one
-- lock. Each business has its own schema in one database, so the key now
-- names the schema with the same two-key form `lock_business_key` uses:
-- (hashtext(current_schema()), hashtext('location_state')). The Rust
-- `locations::lock_location_state` takes exactly this key, so the trigger and
-- the explicit lock stay one lock and the lock order is unchanged.

CREATE OR REPLACE FUNCTION serialize_inventory_location_state()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(current_schema()), hashtext('location_state'));
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION require_active_stock_location()
RETURNS TRIGGER AS $$
DECLARE
    target_is_active BOOLEAN;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(current_schema()), hashtext('location_state'));
    SELECT is_active INTO target_is_active
    FROM inventory_locations
    WHERE id = NEW.location_id
    FOR KEY SHARE;
    IF target_is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'stock location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'stock_location_active';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
