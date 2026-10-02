CREATE TABLE brands (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    logo BYTEA,
    logo_mime TEXT CHECK (logo_mime IN ('image/png', 'image/webp', 'image/jpeg', 'image/svg+xml')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK ((logo IS NULL) = (logo_mime IS NULL))
);
CREATE UNIQUE INDEX brands_name_unique ON brands (lower(name));

CREATE TABLE product_images (
    id TEXT PRIMARY KEY,
    variant_id TEXT NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
    bytes BYTEA NOT NULL,
    mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/webp', 'image/jpeg')),
    position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);
CREATE INDEX product_images_variant_id_idx ON product_images (variant_id, position, id);
CREATE UNIQUE INDEX product_images_one_primary_idx ON product_images (variant_id)
    WHERE is_primary AND is_active;

ALTER TABLE products ADD COLUMN brand_id TEXT REFERENCES brands (id) ON DELETE SET NULL;
CREATE INDEX products_brand_id_idx ON products (brand_id);

INSERT INTO brands (id, name)
SELECT gen_random_uuid()::text, name
FROM (
    SELECT DISTINCT ON (lower(btrim(brand))) btrim(brand) AS name
    FROM products
    WHERE btrim(brand) <> ''
    ORDER BY lower(btrim(brand)), btrim(brand)
) names;

UPDATE products p SET brand_id = b.id
FROM brands b WHERE lower(b.name) = lower(btrim(p.brand));
