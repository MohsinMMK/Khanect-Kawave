-- Status, person and ID properties (reserved 0105), and a property's type
-- may now change after it is added (the API converts each value and clears
-- what does not fit). Descriptive only: nothing financial or stock-related
-- reads a custom property, so every invariant and sealed document is as
-- before.
--
-- * `status`: one of its options, like a choice; each option also names its
--   group (`todo`, `in_progress` or `done`) inside `options`.
-- * `person`: the ids of the shop's staff (`users`) a record names.
-- * `unique_id`: a number the shop never types, given to every record in
--   the order they were added, shown after `id_prefix`. `next_number` is
--   the number the next record gets.

ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_type_valid,
    DROP CONSTRAINT custom_properties_options_valid;

ALTER TABLE custom_properties
    ADD COLUMN id_prefix TEXT,
    ADD COLUMN next_number INTEGER NOT NULL DEFAULT 1,
    ADD CONSTRAINT custom_properties_type_valid
        CHECK (property_type IN (
            'text', 'number', 'money', 'select', 'multi_select', 'date',
            'checkbox', 'phone', 'email', 'url', 'relation',
            'status', 'person', 'unique_id'
        )),
    ADD CONSTRAINT custom_properties_options_valid
        CHECK (
            jsonb_typeof(options) = 'array'
            AND (
                property_type IN ('select', 'multi_select', 'status')
                OR jsonb_array_length(options) = 0
            )
        ),
    -- Only an ID property has a prefix: letters and figures, at most ten.
    ADD CONSTRAINT custom_properties_id_prefix_valid
        CHECK (
            id_prefix IS NULL
            OR (property_type = 'unique_id' AND id_prefix ~ '^[A-Za-z0-9]{1,10}$')
        ),
    ADD CONSTRAINT custom_properties_next_number_valid CHECK (next_number >= 1);
