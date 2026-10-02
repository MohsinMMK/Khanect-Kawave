-- Parties (customer and/or supplier) and catalog. Device identity is string-based.

CREATE TABLE parties (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    is_customer BOOLEAN NOT NULL DEFAULT FALSE,
    is_supplier BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (is_customer OR is_supplier)
);

CREATE INDEX parties_name_idx ON parties (display_name);

CREATE TABLE products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

CREATE TABLE variants (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products (id),
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    tracking_mode TEXT NOT NULL CHECK (tracking_mode IN ('serialized', 'quantity')),
    condition_default TEXT NOT NULL CHECK (
        condition_default IN ('new', 'used', 'refurbished')
    ),
    required_identifier_kind TEXT CHECK (
        required_identifier_kind IS NULL
        OR required_identifier_kind IN ('imei', 'serial')
    ),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (
            tracking_mode = 'serialized'
            AND required_identifier_kind IS NOT NULL
        )
        OR (
            tracking_mode = 'quantity'
            AND required_identifier_kind IS NULL
        )
    )
);

CREATE INDEX variants_product_id_idx ON variants (product_id);

CREATE TABLE services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

-- Physical device. Dual IMEI is two identifier rows on one device.
CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    condition_at_acquisition TEXT NOT NULL CHECK (
        condition_at_acquisition IN ('new', 'used', 'refurbished')
    ),
    status TEXT NOT NULL CHECK (
        status IN (
            'available',
            'return_hold',
            'sold',
            'returned_to_supplier',
            'written_off'
        )
    ),
    acquisition_cost NUMERIC(20, 2),
    current_cost NUMERIC(20, 2),
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX devices_variant_id_idx ON devices (variant_id);
CREATE INDEX devices_status_idx ON devices (status);

CREATE TABLE device_identifiers (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices (id),
    identifier_type TEXT NOT NULL CHECK (identifier_type IN ('imei', 'serial')),
    value TEXT NOT NULL,
    manufacturer_scope TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (value <> ''),
    CHECK (
        (
            identifier_type = 'imei'
            AND manufacturer_scope IS NULL
        )
        OR (
            identifier_type = 'serial'
            AND manufacturer_scope IS NOT NULL
            AND manufacturer_scope <> ''
        )
    )
);

-- IMEI uniqueness is global. Serial uniqueness is manufacturer-scoped.
CREATE UNIQUE INDEX device_identifiers_imei_unique
    ON device_identifiers (value)
    WHERE identifier_type = 'imei';

CREATE UNIQUE INDEX device_identifiers_serial_unique
    ON device_identifiers (manufacturer_scope, value)
    WHERE identifier_type = 'serial';

CREATE INDEX device_identifiers_device_id_idx ON device_identifiers (device_id);

CREATE TABLE device_identifier_corrections (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices (id),
    identifier_id TEXT REFERENCES device_identifiers (id),
    identifier_type TEXT NOT NULL CHECK (identifier_type IN ('imei', 'serial')),
    old_value TEXT NOT NULL,
    new_value TEXT NOT NULL,
    reason TEXT NOT NULL,
    corrected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id TEXT NOT NULL REFERENCES users (id)
);
