-- Product trims (editions such as Pro / Pro Max) between products and variants.
-- Products stay the model-family level; variants optionally hang under a trim.
CREATE TABLE product_trims (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX product_trims_product_name_uniq ON product_trims (product_id, lower(name));
CREATE INDEX product_trims_product_id_idx ON product_trims (product_id);

ALTER TABLE variants
    ADD COLUMN trim_id TEXT REFERENCES product_trims (id) ON DELETE SET NULL;
CREATE INDEX variants_trim_id_idx ON variants (trim_id);
