-- Custom property archive, create keys and saved view versions (reserved
-- 0104). Descriptive only: nothing financial or stock-related reads these
-- tables, so every invariant and sealed document is as before.

-- 1. Removing a custom property archives it instead of deleting the row, so
--    the definition stays for the audit trail. Its values are cleared (and
--    audited record by record) when it is archived. An archived property no
--    longer holds its name: a new one may reuse it.
ALTER TABLE custom_properties
    ADD COLUMN archived_at TIMESTAMPTZ,
    ADD COLUMN archived_by_user_id TEXT REFERENCES users (id),
    ADD CONSTRAINT custom_properties_archive_facts
        CHECK ((archived_at IS NULL) = (archived_by_user_id IS NULL));

DROP INDEX custom_properties_name_idx;

CREATE UNIQUE INDEX custom_properties_name_idx
    ON custom_properties (record_kind, lower(name))
    WHERE archived_at IS NULL;

-- 2. Adding a property or a label printer is created once per request key:
--    a retry with the same key and the same request returns the saved
--    record. Existing rows keep NULL; no backfill.
ALTER TABLE custom_properties
    ADD COLUMN idempotency_key TEXT
        CONSTRAINT custom_properties_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    ADD COLUMN request_hash TEXT,
    ADD CONSTRAINT custom_properties_idempotency_facts
        CHECK ((idempotency_key IS NULL) = (request_hash IS NULL));

CREATE UNIQUE INDEX custom_properties_author_idempotency_key
    ON custom_properties (created_by_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

ALTER TABLE label_printers
    ADD COLUMN idempotency_key TEXT
        CONSTRAINT label_printers_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    ADD COLUMN request_hash TEXT,
    ADD CONSTRAINT label_printers_idempotency_facts
        CHECK ((idempotency_key IS NULL) = (request_hash IS NULL));

CREATE UNIQUE INDEX label_printers_author_idempotency_key
    ON label_printers (created_by_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- 3. A saved view set carries a version. A save names the version it
--    replaces, and a save over a newer version is refused instead of
--    silently overwriting another device's change.
ALTER TABLE database_view_sets
    ADD COLUMN version BIGINT NOT NULL DEFAULT 1,
    ADD CONSTRAINT database_view_sets_version_valid CHECK (version >= 1);

-- 4. Custom properties also describe suppliers, catalog products (models),
--    brands, services and devices, and a linked record property may link to
--    any of these kinds. Existing rows are customers or catalog items, so
--    both checks still hold for them. A choice's colour lives in the options
--    JSON (a named badge colour, filled in by the API when absent), so it
--    needs no column.
ALTER TABLE custom_properties
    DROP CONSTRAINT custom_properties_record_kind_valid,
    DROP CONSTRAINT custom_properties_target_kind_valid,
    ADD CONSTRAINT custom_properties_record_kind_valid
        CHECK (
            record_kind IN (
                'customer', 'supplier', 'catalog_item', 'catalog_product',
                'catalog_brand', 'catalog_service', 'device'
            )
        ),
    ADD CONSTRAINT custom_properties_target_kind_valid
        CHECK (
            (property_type = 'relation') = (target_kind IS NOT NULL)
            AND (
                target_kind IS NULL
                OR target_kind IN (
                    'customer', 'supplier', 'catalog_item', 'catalog_product',
                    'catalog_brand', 'catalog_service', 'device'
                )
            )
        );
