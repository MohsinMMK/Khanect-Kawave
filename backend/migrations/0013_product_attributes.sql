ALTER TABLE products
    ADD COLUMN attributes JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD CONSTRAINT products_attributes_array CHECK (jsonb_typeof(attributes) = 'array');
