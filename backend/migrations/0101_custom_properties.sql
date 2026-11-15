-- Custom properties (reserved 0101). Properties a shop adds itself to its
-- customers and catalog items, with one value per record, shown as columns
-- and property rows by the shared database screens. Descriptive only:
-- nothing financial or stock-related reads them, so every invariant and
-- sealed document is as before. An amount is kept as text inside the JSON
-- value, never as a money column.

CREATE TABLE custom_properties (
    id TEXT PRIMARY KEY,
    -- The kind of record the property belongs to.
    record_kind TEXT NOT NULL,
    name TEXT NOT NULL,
    property_type TEXT NOT NULL,
    -- The choices of a select or multi_select property, in order:
    -- [{"id": "...", "label": "..."}]. Empty for every other type.
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    position INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    CONSTRAINT custom_properties_record_kind_valid
        CHECK (record_kind IN ('customer', 'catalog_item')),
    CONSTRAINT custom_properties_name_valid
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
    CONSTRAINT custom_properties_type_valid
        CHECK (property_type IN (
            'text', 'number', 'money', 'select', 'multi_select', 'date',
            'checkbox', 'phone', 'email', 'url'
        )),
    CONSTRAINT custom_properties_options_valid
        CHECK (
            jsonb_typeof(options) = 'array'
            AND (
                property_type IN ('select', 'multi_select')
                OR jsonb_array_length(options) = 0
            )
        ),
    CONSTRAINT custom_properties_position_valid CHECK (position >= 0),
    CONSTRAINT custom_properties_version_valid CHECK (version >= 1)
);

-- A record kind never has two properties with the same name.
CREATE UNIQUE INDEX custom_properties_name_idx
    ON custom_properties (record_kind, lower(name));

-- One value per property and record. `record_id` is a customer's party id
-- or an item's variant id, by the property's record kind; the API checks it
-- exists. A blank value has no row.
CREATE TABLE custom_property_values (
    property_id TEXT NOT NULL REFERENCES custom_properties (id) ON DELETE CASCADE,
    record_id TEXT NOT NULL,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    PRIMARY KEY (property_id, record_id),
    CONSTRAINT custom_property_values_value_valid
        CHECK (jsonb_typeof(value) IN ('string', 'boolean', 'array'))
);

CREATE INDEX custom_property_values_record_idx
    ON custom_property_values (record_id);
