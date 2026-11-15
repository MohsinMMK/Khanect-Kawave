-- Linked record values in their own rows (reserved 0109, owner decision 9).
-- Until now a linked record property kept each record's links as a JSON
-- list in `custom_property_values.value`. Each link is now one row, so the
-- linked record's side and later lookups read links by index instead of
-- unpacking every list. The lists move here in the same transaction, in
-- their order, and their old rows go. Descriptive only: nothing financial
-- or stock-related reads a link.

CREATE TABLE custom_property_links (
    property_id TEXT NOT NULL REFERENCES custom_properties (id) ON DELETE CASCADE,
    -- The record that holds the link, of the property's record kind.
    record_id TEXT NOT NULL,
    -- The linked record, of the property's target kind.
    target_id TEXT NOT NULL,
    -- The link's place in the record's list, from 0.
    position INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    PRIMARY KEY (property_id, record_id, target_id),
    CONSTRAINT custom_property_links_target_valid CHECK (target_id <> ''),
    CONSTRAINT custom_property_links_position_valid CHECK (position >= 0)
);

-- The linked record's side: every record that links to it.
CREATE INDEX custom_property_links_target_idx
    ON custom_property_links (property_id, target_id);

INSERT INTO custom_property_links (
    property_id, record_id, target_id, position, created_at, created_by_user_id
)
SELECT property_id, record_id, target_id,
       (row_number() OVER (
            PARTITION BY property_id, record_id ORDER BY first_place
       ) - 1)::int,
       updated_at, updated_by_user_id
FROM (
    SELECT value.property_id, value.record_id, link.target_id,
           min(link.place) AS first_place,
           value.updated_at, value.updated_by_user_id
    FROM custom_property_values value
    JOIN custom_properties property ON property.id = value.property_id
    CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(value.value) = 'array' THEN value.value ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS link(target_id, place)
    WHERE property.property_type = 'relation' AND link.target_id <> ''
    GROUP BY value.property_id, value.record_id, link.target_id,
             value.updated_at, value.updated_by_user_id
) AS links;

DELETE FROM custom_property_values value
USING custom_properties property
WHERE property.id = value.property_id AND property.property_type = 'relation';
