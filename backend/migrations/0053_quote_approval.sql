-- Quote approval is an operational agreement, never stock/GL/AR posting.
-- Tenant schemas contain their own rows; explicit business binding additionally
-- prevents a wrong-pool/token mix-up. No bearer secret is stored in these tables.
CREATE TABLE quote_revisions (
    id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items(id),
    business_id TEXT NOT NULL CHECK (length(business_id) BETWEEN 1 AND 128),
    revision_number INTEGER NOT NULL CHECK (revision_number > 0),
    issued_work_version INTEGER NOT NULL CHECK (issued_work_version > 0),
    snapshot_hash TEXT NOT NULL CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
    public_snapshot JSONB NOT NULL CHECK (jsonb_typeof(public_snapshot) = 'object'),
    state TEXT NOT NULL CHECK (state IN ('pending','accepted','superseded','cancelled')),
    expires_at TIMESTAMPTZ NOT NULL,
    issued_by_user_id TEXT NOT NULL REFERENCES users(id),
    issued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(work_item_id,revision_number),
    UNIQUE(id,business_id,work_item_id,snapshot_hash),
    CHECK (expires_at > issued_at)
);

ALTER TABLE sales_work_items ADD COLUMN quote_revision_id TEXT REFERENCES quote_revisions(id);

CREATE TABLE quote_resource_grants (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    business_id TEXT NOT NULL,
    work_item_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    snapshot_hash TEXT NOT NULL,
    recipient_email TEXT NOT NULL CHECK (length(recipient_email) BETWEEN 3 AND 254),
    scope TEXT NOT NULL CHECK (scope IN ('view','approve')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    revoked_at TIMESTAMPTZ,
    revocation_reason TEXT,
    FOREIGN KEY(revision_id,business_id,work_item_id,snapshot_hash)
        REFERENCES quote_revisions(id,business_id,work_item_id,snapshot_hash),
    CHECK ((revoked_at IS NULL) = (revocation_reason IS NULL)),
    CHECK (expires_at > created_at)
);

CREATE TABLE quote_approval_receipts (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    work_item_id TEXT NOT NULL UNIQUE,
    revision_id TEXT NOT NULL UNIQUE,
    snapshot_hash TEXT NOT NULL,
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('staff','customer_recipient')),
    actor_user_id TEXT REFERENCES users(id),
    grant_id TEXT REFERENCES quote_resource_grants(id),
    evidence JSONB NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY(revision_id,business_id,work_item_id,snapshot_hash)
        REFERENCES quote_revisions(id,business_id,work_item_id,snapshot_hash),
    CHECK ((actor_kind='staff' AND actor_user_id IS NOT NULL AND grant_id IS NULL)
        OR (actor_kind='customer_recipient' AND actor_user_id IS NULL AND grant_id IS NOT NULL))
);

CREATE TABLE quote_mutation_requests (
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('staff','customer_recipient')),
    actor_key TEXT NOT NULL,
    request_key TEXT NOT NULL CHECK (length(request_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    operation TEXT NOT NULL,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items(id),
    result JSONB NOT NULL CHECK (jsonb_typeof(result) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(actor_kind,actor_key,operation,request_key)
);

CREATE INDEX quote_resource_grants_revision_idx ON quote_resource_grants(revision_id);
CREATE INDEX quote_revisions_work_idx ON quote_revisions(work_item_id,revision_number DESC);

CREATE FUNCTION protect_quote_revision_snapshot() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'quotation revision history is immutable' USING ERRCODE='23514';
    END IF;
    IF (NEW.id,NEW.work_item_id,NEW.business_id,NEW.revision_number,
        NEW.issued_work_version,NEW.snapshot_hash,NEW.public_snapshot,
        NEW.expires_at,NEW.issued_by_user_id,NEW.issued_at)
       IS DISTINCT FROM
       (OLD.id,OLD.work_item_id,OLD.business_id,OLD.revision_number,
        OLD.issued_work_version,OLD.snapshot_hash,OLD.public_snapshot,
        OLD.expires_at,OLD.issued_by_user_id,OLD.issued_at) THEN
        RAISE EXCEPTION 'quotation revision snapshot is immutable' USING ERRCODE='23514';
    END IF;
    IF NEW.state IS DISTINCT FROM OLD.state
       AND NOT (OLD.state='pending' AND NEW.state IN ('accepted','superseded','cancelled')) THEN
        RAISE EXCEPTION 'quotation revision transition is invalid' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_revision_snapshot_immutable BEFORE UPDATE OR DELETE ON quote_revisions
FOR EACH ROW EXECUTE FUNCTION protect_quote_revision_snapshot();

CREATE FUNCTION protect_quote_immutable_fact() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'quotation approval and request history is immutable' USING ERRCODE='23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_approval_receipt_immutable BEFORE UPDATE OR DELETE ON quote_approval_receipts
FOR EACH ROW EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_request_immutable BEFORE UPDATE OR DELETE ON quote_mutation_requests
FOR EACH ROW EXECUTE FUNCTION protect_quote_immutable_fact();

CREATE FUNCTION protect_quote_resource_grant() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'quotation grant history is immutable' USING ERRCODE='23514';
    END IF;
    IF (NEW.id,NEW.token_hash,NEW.business_id,NEW.work_item_id,NEW.revision_id,
        NEW.snapshot_hash,NEW.recipient_email,NEW.scope,NEW.expires_at,
        NEW.created_by_user_id,NEW.created_at)
        IS DISTINCT FROM
       (OLD.id,OLD.token_hash,OLD.business_id,OLD.work_item_id,OLD.revision_id,
        OLD.snapshot_hash,OLD.recipient_email,OLD.scope,OLD.expires_at,
        OLD.created_by_user_id,OLD.created_at)
       OR (OLD.revoked_at IS NOT NULL AND
           (NEW.revoked_at,NEW.revocation_reason) IS DISTINCT FROM (OLD.revoked_at,OLD.revocation_reason)) THEN
        RAISE EXCEPTION 'quotation grant binding is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_resource_grant_immutable BEFORE UPDATE OR DELETE ON quote_resource_grants
FOR EACH ROW EXECUTE FUNCTION protect_quote_resource_grant();

-- Row history guards cannot stop TRUNCATE; cover statement mutation too.
CREATE TRIGGER quote_revision_no_truncate BEFORE TRUNCATE ON quote_revisions
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_resource_grant_no_truncate BEFORE TRUNCATE ON quote_resource_grants
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_approval_receipt_no_truncate BEFORE TRUNCATE ON quote_approval_receipts
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_request_no_truncate BEFORE TRUNCATE ON quote_mutation_requests
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();
