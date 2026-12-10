-- Café shop type (business-type program, wave 1.1, 10 December 2026). Shop
-- configuration only: no shop changes type, and no document, stock, ledger,
-- balance or device record changes.

-- A café is a fourth shop type. Like a restaurant (0115) it never tracks
-- devices, so trade-ins and warranties stay off with it (0010).
ALTER TABLE shop_settings
    DROP CONSTRAINT shop_settings_business_profile_check,
    ADD CONSTRAINT shop_settings_business_profile_check
        CHECK (business_profile IN ('electronics', 'general_retail', 'restaurant', 'cafe')),
    DROP CONSTRAINT shop_settings_restaurant_without_devices,
    ADD CONSTRAINT shop_settings_menu_shop_without_devices
        CHECK (business_profile NOT IN ('restaurant', 'cafe') OR NOT capability_device_identity);
