-- Restaurant shop type and table service (owner request of 2 December 2026).
-- Shop configuration and non-posting working state only: no posted document,
-- stock, ledger, balance or device record changes.

-- A restaurant is a third shop type. It never tracks devices, so trade-ins
-- and warranties (which need device tracking, 0010) stay off with it.
ALTER TABLE shop_settings
    DROP CONSTRAINT shop_settings_business_profile_check,
    ADD CONSTRAINT shop_settings_business_profile_check
        CHECK (business_profile IN ('electronics', 'general_retail', 'restaurant')),
    ADD COLUMN capability_table_service BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT shop_settings_restaurant_without_devices
        CHECK (business_profile <> 'restaurant' OR NOT capability_device_identity);

-- The order type and table of a held sale, copied from its content when it is
-- saved so the open-orders list never parses content. Earlier held sales have
-- neither. Adding nullable columns fires no row trigger, so closed held sales
-- stay as they were.
ALTER TABLE pos_held_carts
    ADD COLUMN order_type TEXT CONSTRAINT pos_held_carts_order_type_valid
        CHECK (order_type IS NULL OR order_type IN ('dine_in', 'takeaway', 'delivery')),
    ADD COLUMN table_label TEXT CONSTRAINT pos_held_carts_table_label_valid
        CHECK (
            table_label IS NULL
            OR (char_length(table_label) BETWEEN 1 AND 40 AND table_label = btrim(table_label))
        );
