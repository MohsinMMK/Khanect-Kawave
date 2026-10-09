-- UX simplification B1 (reserved 0082). Server-saved POS held carts.
-- Held carts are non-posting working state: no stock, ledger, receivable, price or
-- catalog effect, and no authority. Posting through POST /api/sales fully
-- revalidates the submitted sale and consumes the held cart in that transaction.
CREATE TABLE pos_held_carts (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    status TEXT NOT NULL CONSTRAINT pos_held_carts_status_valid
        CHECK (status IN ('open', 'consumed', 'discarded')),
    version INTEGER NOT NULL CONSTRAINT pos_held_carts_version_positive CHECK (version > 0),
    party_id TEXT CONSTRAINT pos_held_carts_party_fk REFERENCES parties(id),
    content JSONB NOT NULL CONSTRAINT pos_held_carts_content_object
        CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 262144),
    -- Derived from content at write time so register rows never parse content.
    line_count INTEGER NOT NULL CONSTRAINT pos_held_carts_line_count_valid
        CHECK (line_count BETWEEN 1 AND 200),
    estimated_gross NUMERIC(20, 2) CONSTRAINT pos_held_carts_estimated_gross_valid
        CHECK (estimated_gross IS NULL OR estimated_gross >= 0),
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    updated_by_user_id TEXT NOT NULL REFERENCES users(id),
    idempotency_key TEXT NOT NULL CONSTRAINT pos_held_carts_idempotency_key_length
        CHECK (length(idempotency_key) BETWEEN 1 AND 80),
    payload_hash TEXT NOT NULL CONSTRAINT pos_held_carts_payload_hash_valid
        CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    consumed_document_id TEXT CONSTRAINT pos_held_carts_consumed_document_unique UNIQUE
        REFERENCES documents(id),
    consumed_by_user_id TEXT REFERENCES users(id),
    consumed_at TIMESTAMPTZ,
    discarded_by_user_id TEXT REFERENCES users(id),
    discarded_at TIMESTAMPTZ,
    CONSTRAINT pos_held_carts_creator_key_unique UNIQUE (created_by_user_id, idempotency_key),
    CONSTRAINT pos_held_carts_consumed_facts CHECK (
        (status = 'consumed') = (consumed_document_id IS NOT NULL)
        AND (consumed_document_id IS NULL) = (consumed_by_user_id IS NULL)
        AND (consumed_document_id IS NULL) = (consumed_at IS NULL)
    ),
    CONSTRAINT pos_held_carts_discarded_facts CHECK (
        (status = 'discarded') = (discarded_at IS NOT NULL)
        AND (discarded_at IS NULL) = (discarded_by_user_id IS NULL)
    ),
    CONSTRAINT pos_held_carts_updated_after_created CHECK (updated_at >= created_at)
);

CREATE INDEX pos_held_carts_open_recent_idx
    ON pos_held_carts (updated_at DESC, id DESC) WHERE status = 'open';
CREATE INDEX pos_held_carts_open_creator_recent_idx
    ON pos_held_carts (created_by_user_id, updated_at DESC, id DESC) WHERE status = 'open';

-- Ordinary SQL guard (not protection from a privileged administrator): no
-- delete/truncate; only open held carts change; every change is one CAS step;
-- identity, creator, idempotency binding and creation time never change.
CREATE FUNCTION guard_pos_held_cart() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'POS held carts are discarded, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'open' THEN
        RAISE EXCEPTION 'closed POS held carts are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
        RAISE EXCEPTION 'POS held cart version must advance by one' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.created_by_user_id, NEW.idempotency_key, NEW.payload_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.created_by_user_id, OLD.idempotency_key, OLD.payload_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'POS held cart identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_held_carts_guard BEFORE UPDATE OR DELETE ON pos_held_carts
FOR EACH ROW EXECUTE FUNCTION guard_pos_held_cart();

CREATE FUNCTION forbid_pos_held_cart_truncate() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'POS held carts are discarded, never truncated' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_held_carts_no_truncate BEFORE TRUNCATE ON pos_held_carts
FOR EACH STATEMENT EXECUTE FUNCTION forbid_pos_held_cart_truncate();
