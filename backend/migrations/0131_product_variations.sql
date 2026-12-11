-- Product variations and the clothing shop type (business-type program, wave
-- 3.1, 11 December 2026). Catalog and shop configuration only: no shop
-- changes type, and no document, stock, ledger, balance or device record
-- changes.

-- What a product's items differ by, such as Size and Color: one to three
-- names, in the order staff choose. Existing products have none.
ALTER TABLE products
    ADD COLUMN variation_names TEXT[] NOT NULL DEFAULT '{}'
        CONSTRAINT products_variation_names_check
        CHECK (cardinality(variation_names) <= 3
               AND array_position(variation_names, NULL) IS NULL
               AND array_position(variation_names, '') IS NULL);

-- An item's own value for each of those names. The item's name still carries
-- them in words, so documents and receipts read as before.
ALTER TABLE variants
    ADD COLUMN variation_1 TEXT CHECK (char_length(btrim(variation_1)) BETWEEN 1 AND 60),
    ADD COLUMN variation_2 TEXT CHECK (char_length(btrim(variation_2)) BETWEEN 1 AND 60),
    ADD COLUMN variation_3 TEXT CHECK (char_length(btrim(variation_3)) BETWEEN 1 AND 60),
    ADD CONSTRAINT variants_variations_in_order
        CHECK ((variation_2 IS NULL OR variation_1 IS NOT NULL)
               AND (variation_3 IS NULL OR variation_2 IS NOT NULL));

-- A product has one active item for each mix. Items without variations, and
-- archived ones, are left alone.
CREATE UNIQUE INDEX variants_variations_unique ON variants (
    product_id,
    COALESCE(trim_id, ''),
    condition_default,
    lower(variation_1),
    lower(COALESCE(variation_2, '')),
    lower(COALESCE(variation_3, ''))
) WHERE variation_1 IS NOT NULL AND is_active;

-- A clothing shop is a fifth type. Like a restaurant and a café it never
-- tracks devices (0127).
ALTER TABLE shop_settings
    DROP CONSTRAINT shop_settings_business_profile_check,
    ADD CONSTRAINT shop_settings_business_profile_check
        CHECK (business_profile IN ('electronics', 'general_retail', 'restaurant', 'cafe', 'clothing')),
    DROP CONSTRAINT shop_settings_menu_shop_without_devices,
    ADD CONSTRAINT shop_settings_type_without_devices
        CHECK (business_profile NOT IN ('restaurant', 'cafe', 'clothing') OR NOT capability_device_identity);
