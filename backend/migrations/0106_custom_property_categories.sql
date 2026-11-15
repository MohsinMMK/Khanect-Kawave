-- Category properties (reserved 0106; owner approval 15 Nov 2026, CAT-3).
-- Catalog categories carry the shop's own properties like brands and
-- services do, and a linked record property may link to a category.
-- Existing rows keep their kinds, so both checks still hold for them.
-- Descriptive only: nothing financial or stock-related reads a custom
-- property, so every invariant and sealed document is as before.

ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_record_kind_valid,
    DROP CONSTRAINT custom_properties_target_kind_valid,
    ADD CONSTRAINT custom_properties_record_kind_valid
        CHECK (
            record_kind IN (
                'customer', 'supplier', 'catalog_item', 'catalog_product',
                'catalog_brand', 'catalog_category', 'catalog_service',
                'device'
            )
        ),
    ADD CONSTRAINT custom_properties_target_kind_valid
        CHECK (
            (property_type = 'relation') = (target_kind IS NOT NULL)
            AND (
                target_kind IS NULL
                OR target_kind IN (
                    'customer', 'supplier', 'catalog_item', 'catalog_product',
                    'catalog_brand', 'catalog_category', 'catalog_service',
                    'device'
                )
            )
        );
