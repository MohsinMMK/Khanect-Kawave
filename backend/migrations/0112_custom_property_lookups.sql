-- Lookups and rollups (reserved 0112; DB-1, owner approval 15 Nov 2026,
-- decisions 11 and 18). Two property types a shop never types into:
--
-- * `lookup`: through a linked record property of the same kind, or one of
--   the kind's built-in links, shows a field of each linked record (its
--   name, or one of that kind's own properties).
-- * `rollup`: through the same links, counts the linked records, or sums,
--   averages or takes the least or most of a number or money property of
--   theirs, or of the posted total of linked invoices or bills.
--
-- `source` holds where each reads from: `{via: {property} | {system},
-- field?: {property} | {built_in}, aggregate?}`. Values are worked out on
-- every read and never stored, so `custom_property_values` holds none for
-- them; a money rollup reads posted documents only. No formulas (decision
-- 18). Descriptive only: no document, posting, price or stock rule reads it.

ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_type_valid;

ALTER TABLE custom_properties
    ADD COLUMN source JSONB,
    ADD CONSTRAINT custom_properties_type_valid
        CHECK (property_type IN (
            'text', 'number', 'money', 'select', 'multi_select', 'date',
            'checkbox', 'phone', 'email', 'url', 'relation',
            'status', 'person', 'unique_id', 'lookup', 'rollup'
        )),
    ADD CONSTRAINT custom_properties_source_valid
        CHECK (
            (property_type IN ('lookup', 'rollup')) = (source IS NOT NULL)
            AND (source IS NULL OR jsonb_typeof(source) = 'object')
        );

