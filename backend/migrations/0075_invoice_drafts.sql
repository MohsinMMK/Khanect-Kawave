-- Invoice redesign B2 (reserved 0075). Server-saved direct-invoice drafts.
-- Drafts are non-posting working state: no stock, ledger, receivable, price or
-- catalog effect, and no authority. Posting through POST /api/sales fully
-- revalidates the submitted sale and consumes the draft in that transaction.
CREATE TABLE invoice_drafts (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    status TEXT NOT NULL CONSTRAINT invoice_drafts_status_valid
        CHECK (status IN ('open', 'consumed', 'discarded')),
    version INTEGER NOT NULL CONSTRAINT invoice_drafts_version_positive CHECK (version > 0),
    party_id TEXT CONSTRAINT invoice_drafts_party_fk REFERENCES parties(id),
    content JSONB NOT NULL CONSTRAINT invoice_drafts_content_object
        CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 262144),
    -- Derived from content at write time so register rows never parse content.
    line_count INTEGER NOT NULL CONSTRAINT invoice_drafts_line_count_valid
        CHECK (line_count BETWEEN 0 AND 200),
    estimated_gross NUMERIC(20, 2) CONSTRAINT invoice_drafts_estimated_gross_valid
        CHECK (estimated_gross IS NULL OR estimated_gross >= 0),
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    updated_by_user_id TEXT NOT NULL REFERENCES users(id),
    idempotency_key TEXT NOT NULL CONSTRAINT invoice_drafts_idempotency_key_length
        CHECK (length(idempotency_key) BETWEEN 1 AND 80),
    payload_hash TEXT NOT NULL CONSTRAINT invoice_drafts_payload_hash_valid
        CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    consumed_document_id TEXT CONSTRAINT invoice_drafts_consumed_document_unique UNIQUE
        REFERENCES documents(id),
    consumed_by_user_id TEXT REFERENCES users(id),
    consumed_at TIMESTAMPTZ,
    discarded_by_user_id TEXT REFERENCES users(id),
    discarded_at TIMESTAMPTZ,
    CONSTRAINT invoice_drafts_creator_key_unique UNIQUE (created_by_user_id, idempotency_key),
    CONSTRAINT invoice_drafts_consumed_facts CHECK (
        (status = 'consumed') = (consumed_document_id IS NOT NULL)
        AND (consumed_document_id IS NULL) = (consumed_by_user_id IS NULL)
        AND (consumed_document_id IS NULL) = (consumed_at IS NULL)
    ),
    CONSTRAINT invoice_drafts_discarded_facts CHECK (
        (status = 'discarded') = (discarded_at IS NOT NULL)
        AND (discarded_at IS NULL) = (discarded_by_user_id IS NULL)
    ),
    CONSTRAINT invoice_drafts_updated_after_created CHECK (updated_at >= created_at)
);

CREATE INDEX invoice_drafts_open_recent_idx
    ON invoice_drafts (updated_at DESC, id DESC) WHERE status = 'open';
CREATE INDEX invoice_drafts_open_creator_recent_idx
    ON invoice_drafts (created_by_user_id, updated_at DESC, id DESC) WHERE status = 'open';

-- Ordinary SQL guard (not protection from a privileged administrator): no
-- delete/truncate; only open drafts change; every change is one CAS step;
-- identity, creator, idempotency binding and creation time never change.
CREATE FUNCTION guard_invoice_draft() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice drafts are discarded, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'open' THEN
        RAISE EXCEPTION 'closed invoice drafts are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
        RAISE EXCEPTION 'invoice draft version must advance by one' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.created_by_user_id, NEW.idempotency_key, NEW.payload_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.created_by_user_id, OLD.idempotency_key, OLD.payload_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'invoice draft identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invoice_drafts_guard BEFORE UPDATE OR DELETE ON invoice_drafts
FOR EACH ROW EXECUTE FUNCTION guard_invoice_draft();

CREATE FUNCTION forbid_invoice_draft_truncate() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'invoice drafts are discarded, never truncated' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invoice_drafts_no_truncate BEFORE TRUNCATE ON invoice_drafts
FOR EACH STATEMENT EXECUTE FUNCTION forbid_invoice_draft_truncate();
