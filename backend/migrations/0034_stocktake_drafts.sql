-- Phase 4 slice: non-posting stocktake drafts (S1=A create/count/preview).
-- This slice must not adjust stock or GL. Approval/posting arrives later.

CREATE TABLE stocktake_sessions (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL REFERENCES inventory_locations (id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status = 'draft'),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    snapshot_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    note TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT UNIQUE,
    created_by_user_id TEXT REFERENCES users (id),
    updated_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (note = btrim(note) AND char_length(note) <= 500)
);

CREATE INDEX stocktake_sessions_location_idx
    ON stocktake_sessions (location_id, created_at DESC);

CREATE TABLE stocktake_expected_lines (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES stocktake_sessions (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    expected_quantity NUMERIC(20, 4) NOT NULL CHECK (expected_quantity >= 0),
    expected_unit_cost NUMERIC(20, 2) NOT NULL CHECK (expected_unit_cost >= 0),
    expected_value NUMERIC(20, 2) NOT NULL CHECK (expected_value >= 0),
    CHECK (
        (device_id IS NULL AND expected_quantity >= 0)
        OR (device_id IS NOT NULL AND expected_quantity IN (0, 1))
    )
);

CREATE UNIQUE INDEX stocktake_expected_lines_unique
    ON stocktake_expected_lines (session_id, variant_id, COALESCE(device_id, ''));

CREATE TABLE stocktake_count_lines (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES stocktake_sessions (id) ON DELETE CASCADE,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    counted_quantity NUMERIC(20, 4) NOT NULL CHECK (counted_quantity >= 0),
    recount_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    counted_by_user_id TEXT REFERENCES users (id),
    counted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (device_id IS NULL AND counted_quantity >= 0)
        OR (device_id IS NOT NULL AND counted_quantity IN (0, 1))
    )
);

CREATE UNIQUE INDEX stocktake_count_lines_unique
    ON stocktake_count_lines (session_id, variant_id, COALESCE(device_id, ''));
