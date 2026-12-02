-- Café menu (owner decision D5 of 2 December 2026): menu sections with an
-- order, colour and icon, and the product facts a café's tickets and receipts
-- need on the server. Catalog description only: no posted document, stock,
-- ledger, balance or device record changes.

-- Categories are a café's menu sections. Each keeps the shop's own order
-- (existing categories take their name order), one of the named badge
-- colours in DESIGN.md and an icon name from the app's menu icon list.
ALTER TABLE catalog_categories
    ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT catalog_categories_sort_order_valid CHECK (sort_order >= 0),
    ADD COLUMN colour TEXT CONSTRAINT catalog_categories_colour_valid
        CHECK (
            colour IS NULL
            OR colour IN ('secondary', 'outline', 'info', 'success', 'warning', 'destructive')
        ),
    ADD COLUMN icon TEXT CONSTRAINT catalog_categories_icon_valid
        CHECK (icon IS NULL OR icon ~ '^[a-z][a-z0-9-]{0,39}$');

UPDATE catalog_categories c
SET sort_order = ordered.position
FROM (
    SELECT id, (row_number() OVER (ORDER BY lower(name), id) - 1)::INTEGER AS position
    FROM catalog_categories
) ordered
WHERE ordered.id = c.id;

-- A product's name in the shop's second language (Arabic in Qatar), the
-- station that prepares it and whether it is sold out for now. Sold out
-- stops Sell from adding the product's items until staff clear it.
ALTER TABLE products
    ADD COLUMN local_name TEXT CONSTRAINT products_local_name_valid
        CHECK (
            local_name IS NULL
            OR (char_length(local_name) BETWEEN 1 AND 200 AND local_name = btrim(local_name))
        ),
    ADD COLUMN station TEXT NOT NULL DEFAULT 'none' CONSTRAINT products_station_valid
        CHECK (station IN ('none', 'bar', 'kitchen', 'counter')),
    ADD COLUMN sold_out BOOLEAN NOT NULL DEFAULT FALSE;
