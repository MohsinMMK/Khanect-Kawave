-- Saved selling prices, customer pricing groups, payment terms, and immutable sale pricing evidence.

ALTER TABLE variants
    ADD COLUMN base_selling_price NUMERIC(20, 2)
        CHECK (base_selling_price IS NULL OR base_selling_price > 0);

ALTER TABLE services
    ADD COLUMN base_selling_price NUMERIC(20, 2)
        CHECK (base_selling_price IS NULL OR base_selling_price > 0);

CREATE TABLE price_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (length(btrim(name)) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX price_groups_name_unique
    ON price_groups (lower(btrim(name)));

CREATE UNIQUE INDEX price_groups_one_default
    ON price_groups ((TRUE))
    WHERE is_default;

CREATE TABLE price_group_prices (
    id TEXT PRIMARY KEY,
    price_group_id TEXT NOT NULL REFERENCES price_groups (id) ON DELETE CASCADE,
    variant_id TEXT REFERENCES variants (id) ON DELETE CASCADE,
    service_id TEXT REFERENCES services (id) ON DELETE CASCADE,
    selling_price NUMERIC(20, 2) NOT NULL CHECK (selling_price > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((variant_id IS NOT NULL) <> (service_id IS NOT NULL))
);

CREATE UNIQUE INDEX price_group_prices_variant_unique
    ON price_group_prices (price_group_id, variant_id)
    WHERE variant_id IS NOT NULL;

CREATE UNIQUE INDEX price_group_prices_service_unique
    ON price_group_prices (price_group_id, service_id)
    WHERE service_id IS NOT NULL;

CREATE TABLE customer_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    price_group_id TEXT REFERENCES price_groups (id) ON DELETE SET NULL,
    payment_terms_days INTEGER NOT NULL DEFAULT 0
        CHECK (payment_terms_days BETWEEN 0 AND 3650),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (length(btrim(name)) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX customer_groups_name_unique
    ON customer_groups (lower(btrim(name)));

ALTER TABLE parties
    ADD COLUMN customer_group_id TEXT REFERENCES customer_groups (id) ON DELETE SET NULL,
    ADD COLUMN customer_payment_terms_days INTEGER
        CHECK (customer_payment_terms_days BETWEEN 0 AND 3650),
    ADD COLUMN supplier_payment_terms_days INTEGER
        CHECK (supplier_payment_terms_days BETWEEN 0 AND 3650);

ALTER TABLE document_lines
    ADD COLUMN pricing_snapshot JSONB;

CREATE INDEX parties_customer_group_idx ON parties (customer_group_id);
