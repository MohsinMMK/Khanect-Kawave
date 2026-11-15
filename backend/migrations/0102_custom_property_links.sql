-- Linked record properties (reserved 0102). A custom property may now link
-- a record to other records: `target_kind` says which kind it links to, and
-- a record's value is the list of linked record ids, kept in
-- `custom_property_values.value` like every other value. The linked record
-- shows the link back, read from the same rows. Descriptive only: nothing
-- financial or stock-related reads a link.

ALTER TABLE custom_properties
    ADD COLUMN target_kind TEXT;

ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_type_valid;

ALTER TABLE custom_properties
    ADD CONSTRAINT custom_properties_type_valid
        CHECK (property_type IN (
            'text', 'number', 'money', 'select', 'multi_select', 'date',
            'checkbox', 'phone', 'email', 'url', 'relation'
        )),
    -- Only a linked record property names what it links to.
    ADD CONSTRAINT custom_properties_target_kind_valid
        CHECK (
            (property_type = 'relation') = (target_kind IS NOT NULL)
            AND (target_kind IS NULL OR target_kind IN ('customer', 'catalog_item'))
        );

-- The linked record's side reads the links of every property that targets
-- its kind.
CREATE INDEX custom_properties_target_kind_idx
    ON custom_properties (target_kind)
    WHERE target_kind IS NOT NULL;
