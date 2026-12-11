-- Hotels (business-type program, waves 6.2 and 6.3, 11 December 2026): rooms,
-- stays and the guest bill. Working state only: a stay's bill is an ordinary
-- held cart, and money posts when that cart becomes an ordinary sale.

-- A hotel is a sixth type. Like a restaurant it never tracks devices (0131).
ALTER TABLE shop_settings
    ADD COLUMN capability_rooms BOOLEAN NOT NULL DEFAULT FALSE,
    DROP CONSTRAINT shop_settings_business_profile_check,
    ADD CONSTRAINT shop_settings_business_profile_check
        CHECK (business_profile IN ('electronics', 'general_retail', 'restaurant', 'cafe', 'clothing', 'hotel')),
    DROP CONSTRAINT shop_settings_type_without_devices,
    ADD CONSTRAINT shop_settings_type_without_devices
        CHECK (business_profile NOT IN ('restaurant', 'cafe', 'clothing', 'hotel') OR NOT capability_device_identity);

-- Housekeeping is a seventh job, under the cashier role (0128).
ALTER TABLE users
    DROP CONSTRAINT users_job_fits_role,
    ADD CONSTRAINT users_job_fits_role CHECK (
        job IS NULL
        OR (role = 'accountant' AND job IN ('manager', 'accountant'))
        OR (role = 'cashier' AND job IN ('cashier', 'waiter', 'kitchen', 'housekeeping'))
    );

-- A room's type is an ordinary made-to-order item, which a night is sold as.
CREATE TABLE rooms (
    id TEXT PRIMARY KEY CONSTRAINT rooms_id_length CHECK (length(id) BETWEEN 1 AND 128),
    label TEXT NOT NULL CONSTRAINT rooms_label_valid
        CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 40),
    area TEXT CONSTRAINT rooms_area_valid
        CHECK (area = btrim(area) AND char_length(area) BETWEEN 1 AND 40),
    variant_id TEXT NOT NULL CONSTRAINT rooms_variant_fk REFERENCES variants (id),
    housekeeping TEXT NOT NULL DEFAULT 'clean' CONSTRAINT rooms_housekeeping_valid
        CHECK (housekeeping IN ('clean', 'dirty', 'out_of_use')),
    sort_order INTEGER NOT NULL DEFAULT 0 CONSTRAINT rooms_sort_order_valid
        CHECK (sort_order >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX rooms_label_unique ON rooms (lower(label));
CREATE INDEX rooms_variant_idx ON rooms (variant_id);

-- Nights run from `arrives_on` up to but not including `departs_on`.
CREATE TABLE stays (
    id TEXT PRIMARY KEY CONSTRAINT stays_id_length CHECK (length(id) BETWEEN 1 AND 128),
    room_id TEXT NOT NULL CONSTRAINT stays_room_fk REFERENCES rooms (id),
    party_id TEXT NOT NULL CONSTRAINT stays_party_fk REFERENCES parties (id),
    arrives_on DATE NOT NULL,
    departs_on DATE NOT NULL,
    nightly_rate NUMERIC(20, 2) NOT NULL CONSTRAINT stays_nightly_rate_valid
        CHECK (nightly_rate >= 0),
    guests INTEGER NOT NULL DEFAULT 1 CONSTRAINT stays_guests_valid
        CHECK (guests BETWEEN 1 AND 20),
    nationality TEXT CONSTRAINT stays_nationality_valid
        CHECK (nationality = btrim(nationality) AND char_length(nationality) BETWEEN 1 AND 60),
    note TEXT CONSTRAINT stays_note_valid CHECK (char_length(note) BETWEEN 1 AND 500),
    status TEXT NOT NULL DEFAULT 'booked' CONSTRAINT stays_status_valid
        CHECK (status IN ('booked', 'in_house', 'checked_out', 'cancelled', 'no_show')),
    version INTEGER NOT NULL DEFAULT 1 CONSTRAINT stays_version_positive CHECK (version > 0),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT stays_nights_valid
        CHECK (departs_on > arrives_on AND departs_on - arrives_on <= 366)
);
CREATE UNIQUE INDEX stays_one_guest_per_room ON stays (room_id) WHERE status = 'in_house';
CREATE INDEX stays_room_dates_idx ON stays (room_id, arrives_on, departs_on)
    WHERE status IN ('booked', 'in_house');
CREATE INDEX stays_dates_idx ON stays (departs_on, arrives_on);
CREATE INDEX stays_party_idx ON stays (party_id);

-- The held carts that billed, or will bill, a stay. A stay has at most one
-- open at a time; a night counts as billed once its cart became a sale.
CREATE TABLE stay_bills (
    held_cart_id TEXT PRIMARY KEY CONSTRAINT stay_bills_held_cart_fk
        REFERENCES pos_held_carts (id),
    stay_id TEXT NOT NULL CONSTRAINT stay_bills_stay_fk REFERENCES stays (id),
    variant_id TEXT NOT NULL CONSTRAINT stay_bills_variant_fk REFERENCES variants (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX stay_bills_stay_idx ON stay_bills (stay_id);

-- Room rates take the shop's own money places (0092).
SELECT align_money_columns();
