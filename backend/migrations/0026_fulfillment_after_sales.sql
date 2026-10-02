ALTER TABLE shop_settings
    ADD COLUMN capability_delivery BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE fulfillment_records (
    id TEXT PRIMARY KEY,
    sale_document_id TEXT NOT NULL REFERENCES documents (id),
    mode TEXT NOT NULL CHECK (mode IN ('pickup', 'delivery', 'immediate_service')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'ready', 'collected', 'out_for_delivery', 'delivered', 'completed', 'cancelled')
    ),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    address_snapshot TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (created_by_user_id, idempotency_key)
);

CREATE INDEX fulfillment_records_sale_idx
    ON fulfillment_records (sale_document_id, created_at, id);

CREATE TABLE fulfillment_record_lines (
    id TEXT PRIMARY KEY,
    fulfillment_id TEXT NOT NULL REFERENCES fulfillment_records (id) ON DELETE CASCADE,
    document_line_id TEXT NOT NULL REFERENCES document_lines (id),
    quantity NUMERIC(20, 4) NOT NULL CHECK (quantity > 0),
    UNIQUE (fulfillment_id, document_line_id)
);

CREATE TABLE fulfillment_events (
    id TEXT PRIMARY KEY,
    fulfillment_id TEXT NOT NULL REFERENCES fulfillment_records (id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX fulfillment_events_record_idx
    ON fulfillment_events (fulfillment_id, created_at, id);

CREATE TABLE fulfillment_transition_idempotency (
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    fulfillment_id TEXT NOT NULL REFERENCES fulfillment_records (id),
    resulting_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_user_id, idempotency_key)
);

ALTER TABLE warranty_claims
    ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD COLUMN updated_by_user_id TEXT REFERENCES users (id);

UPDATE warranty_claims
SET updated_by_user_id = created_by_user_id
WHERE updated_by_user_id IS NULL;

CREATE TABLE warranty_claim_events (
    id TEXT PRIMARY KEY,
    claim_id TEXT NOT NULL REFERENCES warranty_claims (id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    notes_snapshot TEXT NOT NULL DEFAULT '',
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO warranty_claim_events (
    id, claim_id, from_status, to_status, notes_snapshot, actor_user_id, created_at
)
SELECT 'legacy-' || id, id, NULL, status, notes, created_by_user_id, created_at
FROM warranty_claims
WHERE created_by_user_id IS NOT NULL;
