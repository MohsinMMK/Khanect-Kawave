-- The shop's own properties on documents (reserved 0110; owner approval
-- 15 Nov 2026, DB-1). Sales (invoices and their returns), purchases (bills
-- and their returns), quotes (with the sales orders they become, which are
-- the same row) and purchase orders carry custom properties, and a linked
-- record property may link to any of them. Values and links are kept by
-- the document's id in `custom_property_values` and
-- `custom_property_links`, so a posted `documents` row is never written.
-- Descriptive only: no document, posting, journal, price or stock rule
-- reads a custom property, and none is printed.

ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_record_kind_valid,
    DROP CONSTRAINT custom_properties_target_kind_valid,
    ADD CONSTRAINT custom_properties_record_kind_valid
        CHECK (
            record_kind IN (
                'customer', 'supplier', 'catalog_item', 'catalog_product',
                'catalog_brand', 'catalog_category', 'catalog_service',
                'device', 'sale', 'purchase', 'quote', 'purchase_order'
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
                    'device', 'sale', 'purchase', 'quote', 'purchase_order'
                )
            )
        );

ALTER TABLE built_in_property_labels
    DROP CONSTRAINT built_in_property_labels_record_kind_check,
    ADD CONSTRAINT built_in_property_labels_record_kind_check
        CHECK (record_kind IN (
            'customer', 'supplier', 'catalog_item', 'catalog_product', 'catalog_brand',
            'catalog_category', 'catalog_service', 'device',
            'sale', 'purchase', 'quote', 'purchase_order'
        ));

-- A value edit on a document stamps the document (0108).
CREATE OR REPLACE FUNCTION record_kind_entity_type(kind TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE kind
        WHEN 'customer' THEN 'party'
        WHEN 'supplier' THEN 'party'
        WHEN 'catalog_item' THEN 'variant'
        WHEN 'catalog_product' THEN 'product'
        WHEN 'catalog_brand' THEN 'brand'
        WHEN 'catalog_category' THEN 'catalog_category'
        WHEN 'catalog_service' THEN 'service'
        WHEN 'device' THEN 'device'
        WHEN 'sale' THEN 'document'
        WHEN 'purchase' THEN 'document'
        WHEN 'quote' THEN 'sales_work_item'
        WHEN 'purchase_order' THEN 'purchase_order'
        ELSE NULL
    END
$$;
