-- Persist the physical location used by every stock movement. There is no
-- default: every future writer must route deliberately.

ALTER TABLE stock_cost_events
    ADD COLUMN location_id TEXT REFERENCES inventory_locations (id),
    ADD COLUMN location_provenance TEXT;

UPDATE stock_cost_events
SET location_id = (
        SELECT current_location_id FROM shop_settings WHERE id = 1
    ),
    location_provenance = 'legacy_current_shop_backfill';

ALTER TABLE stock_cost_events
    ALTER COLUMN location_id SET NOT NULL,
    ALTER COLUMN location_provenance SET NOT NULL,
    ADD CONSTRAINT stock_cost_events_location_provenance_valid CHECK (
        location_provenance IN (
            'legacy_current_shop_backfill',
            'captured_current_shop',
            'inherited_original_event',
            'inherited_device_state'
        )
    );

CREATE INDEX stock_cost_events_location_variant_idx
    ON stock_cost_events (location_id, variant_id, occurred_at);

ALTER TABLE devices
    ADD COLUMN location_id TEXT REFERENCES inventory_locations (id),
    ADD COLUMN location_provenance TEXT;

WITH latest_stock_location AS (
    SELECT DISTINCT ON (device_id)
           device_id, location_id
    FROM stock_cost_events
    WHERE device_id IS NOT NULL
    ORDER BY device_id, occurred_at DESC, id DESC
)
UPDATE devices d
SET location_id = l.location_id,
    location_provenance = 'legacy_current_shop_backfill'
FROM latest_stock_location l
WHERE d.id = l.device_id
  AND d.status IN ('available', 'return_hold');

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM devices
        WHERE status IN ('available', 'return_hold')
          AND location_id IS NULL
    ) THEN
        RAISE EXCEPTION 'cannot locate legacy in-stock device from stock history';
    END IF;
END;
$$;

ALTER TABLE devices
    ADD CONSTRAINT devices_stock_location_state_valid CHECK (
        (
            status IN ('available', 'return_hold')
            AND location_id IS NOT NULL
            AND location_provenance IS NOT NULL
        ) OR (
            status NOT IN ('available', 'return_hold')
            AND location_id IS NULL
            AND location_provenance IS NULL
        )
    ),
    ADD CONSTRAINT devices_location_provenance_valid CHECK (
        location_provenance IS NULL OR location_provenance IN (
            'legacy_current_shop_backfill',
            'captured_current_shop',
            'inherited_original_event'
        )
    );

CREATE INDEX devices_location_status_idx ON devices (location_id, status);

CREATE OR REPLACE FUNCTION require_active_stock_location()
RETURNS TRIGGER AS $$
DECLARE
    target_is_active BOOLEAN;
BEGIN
    PERFORM pg_advisory_xact_lock(740017);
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

CREATE TRIGGER stock_cost_events_location_active
BEFORE INSERT OR UPDATE OF location_id ON stock_cost_events
FOR EACH ROW EXECUTE FUNCTION require_active_stock_location();

CREATE TRIGGER devices_location_active
BEFORE INSERT OR UPDATE OF location_id ON devices
FOR EACH ROW WHEN (NEW.location_id IS NOT NULL)
EXECUTE FUNCTION require_active_stock_location();
