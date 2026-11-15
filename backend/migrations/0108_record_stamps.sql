-- Created and last-edited stamps for every record a table shows (owner
-- approval, 15 Nov 2026). One row per record, kept by the history log
-- itself: each audit row about a record stamps it in the same transaction,
-- so no write path can forget. Sealed rows (posted documents, revisions)
-- are never written; their stamp lives here. Descriptive only: no
-- document, posting, price or stock rule reads it.

CREATE TABLE record_stamps (
    entity_type TEXT NOT NULL CHECK (entity_type IN (
        'party', 'product', 'variant', 'service', 'brand', 'catalog_category',
        'device', 'document', 'sales_work_item', 'purchase_order'
    )),
    entity_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    -- No foreign key, as for audit actors (0050): the stamp outlives a
    -- removed person. NULL is a write with no person (Kawave itself).
    created_by_user_id TEXT,
    edited_at TIMESTAMPTZ NOT NULL,
    edited_by_user_id TEXT,
    PRIMARY KEY (entity_type, entity_id),
    CHECK (edited_at >= created_at)
);

-- The table name a custom property record kind's values are kept against.
CREATE FUNCTION record_kind_entity_type(kind TEXT)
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
        ELSE NULL
    END
$$;

-- Whether an audited action edits its record. Sending, sharing, reminding,
-- reporting and holding stock are things done with a record, not changes
-- to it, so they leave its stamp alone.
CREATE FUNCTION record_stamp_counts(action TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
    SELECT NOT (
        action LIKE '%share_link%'
        OR action LIKE '%reminder%'
        OR action LIKE '%.send%'
        OR action LIKE '%.view%'
        OR action LIKE 'report.%'
        OR action LIKE 'sales_work.reserv%'
        OR action = 'credit_limit.override'
    )
$$;

CREATE FUNCTION stamp_record_from_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target_type TEXT := NEW.entity_type;
    target_id TEXT := NEW.entity_id;
BEGIN
    IF NEW.entity_type = 'custom_property' THEN
        -- A property value edit counts as editing the record it is on.
        IF NEW.action <> 'custom_property.set_value' THEN
            RETURN NULL;
        END IF;
        target_type := record_kind_entity_type(NEW.payload ->> 'record_kind');
        target_id := NEW.payload ->> 'record_id';
    END IF;
    IF target_type IS NULL OR target_id IS NULL
       OR target_type NOT IN (
           'party', 'product', 'variant', 'service', 'brand', 'catalog_category',
           'device', 'document', 'sales_work_item', 'purchase_order'
       )
       OR NOT record_stamp_counts(NEW.action) THEN
        RETURN NULL;
    END IF;
    INSERT INTO record_stamps AS stamp (
        entity_type, entity_id, created_at, created_by_user_id, edited_at, edited_by_user_id
    ) VALUES (
        target_type, target_id, NEW.occurred_at, NEW.actor_user_id,
        NEW.occurred_at, NEW.actor_user_id
    )
    ON CONFLICT (entity_type, entity_id) DO UPDATE
    SET edited_at = GREATEST(stamp.edited_at, EXCLUDED.edited_at),
        edited_by_user_id = CASE
            WHEN EXCLUDED.edited_at >= stamp.edited_at THEN EXCLUDED.edited_by_user_id
            ELSE stamp.edited_by_user_id
        END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER audit_events_stamp_record AFTER INSERT ON audit_events
    FOR EACH ROW EXECUTE FUNCTION stamp_record_from_audit();

-- Existing history: the earliest counting audit row is the creation, the
-- latest the last edit. Records with no history get no row; screens read
-- the record's own creation time and creator then. No actor is invented.
WITH targets AS (
    SELECT
        CASE WHEN a.entity_type = 'custom_property'
             THEN record_kind_entity_type(a.payload ->> 'record_kind')
             ELSE a.entity_type END AS entity_type,
        CASE WHEN a.entity_type = 'custom_property'
             THEN a.payload ->> 'record_id'
             ELSE a.entity_id END AS entity_id,
        a.occurred_at,
        a.actor_user_id,
        a.id
    FROM audit_events a
    WHERE record_stamp_counts(a.action)
      AND (a.entity_type IN (
               'party', 'product', 'variant', 'service', 'brand', 'catalog_category',
               'device', 'document', 'sales_work_item', 'purchase_order'
           )
           OR (a.entity_type = 'custom_property' AND a.action = 'custom_property.set_value'))
),
ranked AS (
    SELECT t.*,
        row_number() OVER (PARTITION BY entity_type, entity_id ORDER BY occurred_at, id) AS first_rank,
        row_number() OVER (PARTITION BY entity_type, entity_id ORDER BY occurred_at DESC, id DESC) AS last_rank
    FROM targets t
    WHERE entity_type IS NOT NULL AND entity_id IS NOT NULL
)
INSERT INTO record_stamps (
    entity_type, entity_id, created_at, created_by_user_id, edited_at, edited_by_user_id
)
SELECT first.entity_type, first.entity_id, first.occurred_at, first.actor_user_id,
       last.occurred_at, last.actor_user_id
FROM ranked first
JOIN ranked last
  ON last.entity_type = first.entity_type AND last.entity_id = first.entity_id AND last.last_rank = 1
WHERE first.first_rank = 1;

-- A record's history (`GET /api/records/{kind}/{id}/activity`) reads the
-- property value edits made on it by record id.
CREATE INDEX audit_events_custom_value_record_idx
    ON audit_events ((payload ->> 'record_id'))
    WHERE entity_type = 'custom_property' AND action = 'custom_property.set_value';

-- Built-in column names a shop renamed (owner approval, 15 Nov 2026): the
-- name applies shop-wide in every view. Screen words only; documents,
-- books and downloads of accounting figures keep their own names.
CREATE TABLE built_in_property_labels (
    record_kind TEXT NOT NULL CHECK (record_kind IN (
        'customer', 'supplier', 'catalog_item', 'catalog_product', 'catalog_brand',
        'catalog_category', 'catalog_service', 'device'
    )),
    -- The column's id on screen, such as `phone` or `contactPhone`.
    field TEXT NOT NULL CHECK (field ~ '^[A-Za-z][A-Za-z0-9_-]{0,59}$'),
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60 AND label = btrim(label)),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT REFERENCES users (id),
    PRIMARY KEY (record_kind, field)
);
