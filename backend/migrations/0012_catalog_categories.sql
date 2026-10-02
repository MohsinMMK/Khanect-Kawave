CREATE TABLE catalog_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (btrim(name) <> '')
);

CREATE UNIQUE INDEX catalog_categories_name_unique ON catalog_categories (lower(name));

ALTER TABLE products ADD COLUMN category_id TEXT REFERENCES catalog_categories (id);
CREATE INDEX products_category_id_idx ON products (category_id);
