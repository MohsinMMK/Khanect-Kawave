CREATE TABLE catalog_import_commits (
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    result JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_user_id, idempotency_key),
    CHECK (char_length(idempotency_key) BETWEEN 1 AND 80)
);
