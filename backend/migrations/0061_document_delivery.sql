-- Lane 5: tenant-local immutable artifacts, durable requests/attempts/events.
-- No financial/stock writes and no external reminder schedule is enabled.
CREATE TABLE document_artifacts (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 0),
    snapshot_checksum TEXT NOT NULL CHECK (snapshot_checksum ~ '^[0-9a-f]{64}$'),
    input_checksum TEXT NOT NULL CHECK (input_checksum ~ '^[0-9a-f]{64}$'),
    template TEXT NOT NULL CHECK (template IN ('simple', 'detailed')),
    template_version INTEGER NOT NULL CHECK (template_version = 1),
    paper TEXT NOT NULL CHECK (paper IN ('a4', 'a5', 'thermal')),
    pdf_checksum TEXT NOT NULL CHECK (pdf_checksum ~ '^[0-9a-f]{64}$'),
    storage_key TEXT NOT NULL UNIQUE,
    pdf_bytes BYTEA NOT NULL,
    byte_length BIGINT NOT NULL CHECK (byte_length BETWEEN 16 AND 10000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (octet_length(pdf_bytes) = byte_length),
    UNIQUE (business_id, document_id, snapshot_version, snapshot_checksum, template, template_version, paper),
    UNIQUE (business_id, document_id, id)
);
CREATE TABLE document_deliveries (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 0),
    snapshot_checksum TEXT NOT NULL CHECK (snapshot_checksum ~ '^[0-9a-f]{64}$'),
    render_snapshot JSONB NOT NULL,
    input_checksum TEXT NOT NULL CHECK (input_checksum ~ '^[0-9a-f]{64}$'),
    template TEXT NOT NULL CHECK (template IN ('simple', 'detailed')),
    template_version INTEGER NOT NULL CHECK (template_version = 1),
    paper TEXT NOT NULL CHECK (paper IN ('a4', 'a5', 'thermal')),
    recipient_email TEXT NOT NULL,
    recipient_name TEXT,
    purpose TEXT NOT NULL CHECK (purpose IN ('document', 'quote_approval', 'reminder')),
    quote_grant_id TEXT,
    quote_revision INTEGER,
    sealed_notification TEXT,
    artifact_id TEXT,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','rendering','ready','dispatching','provider_accepted','delivered_confirmed','bounced','retry','failed','uncertain','suppressed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 8 CHECK (max_attempts BETWEEN 1 AND 16),
    retry_at TIMESTAMPTZ DEFAULT now(),
    lease_owner TEXT,
    lease_until TIMESTAMPTZ,
    claim_version BIGINT NOT NULL DEFAULT 0,
    provider_message_id TEXT,
    provider_accepted_at TIMESTAMPTZ,
    delivered_confirmed_at TIMESTAMPTZ,
    last_error_code TEXT,
    local_captured_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (business_id, actor_id, idempotency_key),
    UNIQUE (business_id, document_id, id),
    FOREIGN KEY (business_id, document_id, artifact_id) REFERENCES document_artifacts (business_id, document_id, id),
    CHECK ((lease_owner IS NULL) = (lease_until IS NULL)),
    CHECK ((purpose = 'quote_approval') = (quote_grant_id IS NOT NULL AND quote_revision IS NOT NULL)),
    CHECK (purpose <> 'quote_approval' OR (sealed_notification IS NOT NULL OR status IN ('provider_accepted','delivered_confirmed','bounced','suppressed','failed','uncertain')))
);
CREATE INDEX document_deliveries_due ON document_deliveries (retry_at, created_at) WHERE status IN ('queued','ready','retry','rendering');
CREATE INDEX document_deliveries_document ON document_deliveries (business_id, document_id, created_at DESC);
CREATE TABLE document_delivery_attempts (
    id TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL REFERENCES document_deliveries(id),
    ordinal INTEGER NOT NULL CHECK (ordinal > 0),
    claim_version BIGINT NOT NULL,
    lease_owner TEXT NOT NULL,
    dedupe_key TEXT NOT NULL,
    stage TEXT NOT NULL CHECK (stage IN ('rendering','ready','dispatching','complete')),
    send_started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    outcome TEXT,
    error_code TEXT,
    provider_message_id TEXT,
    artifact_checksum TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (delivery_id, ordinal)
);
CREATE TABLE document_delivery_deadletters (
    delivery_id TEXT PRIMARY KEY REFERENCES document_deliveries(id),
    business_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    attempt_id TEXT REFERENCES document_delivery_attempts(id),
    error_code TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE document_delivery_events (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    delivery_id TEXT NOT NULL REFERENCES document_deliveries(id),
    actor_id TEXT,
    event_kind TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE document_delivery_retry_requests (
    business_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    delivery_id TEXT NOT NULL REFERENCES document_deliveries(id),
    resulting_version INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, actor_id, idempotency_key)
);
CREATE FUNCTION document_delivery_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable document delivery record' USING ERRCODE = '23514'; END;
$$;
CREATE TRIGGER document_artifacts_immutable BEFORE UPDATE OR DELETE ON document_artifacts FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_events_immutable BEFORE UPDATE OR DELETE ON document_delivery_events FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_retry_requests_immutable BEFORE UPDATE OR DELETE ON document_delivery_retry_requests FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_deadletters_immutable BEFORE UPDATE OR DELETE ON document_delivery_deadletters FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();
CREATE FUNCTION document_delivery_input_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'delivery source is retained' USING ERRCODE = '23514'; END IF;
    IF (NEW.id,NEW.business_id,NEW.document_id,NEW.actor_id,NEW.idempotency_key,NEW.request_hash,
        NEW.snapshot_version,NEW.snapshot_checksum,NEW.render_snapshot,NEW.input_checksum,
        NEW.template,NEW.template_version,NEW.paper,NEW.recipient_email,NEW.recipient_name,
        NEW.purpose,NEW.quote_grant_id,NEW.quote_revision,NEW.max_attempts,NEW.created_at)
       IS DISTINCT FROM
       (OLD.id,OLD.business_id,OLD.document_id,OLD.actor_id,OLD.idempotency_key,OLD.request_hash,
        OLD.snapshot_version,OLD.snapshot_checksum,OLD.render_snapshot,OLD.input_checksum,
        OLD.template,OLD.template_version,OLD.paper,OLD.recipient_email,OLD.recipient_name,
        OLD.purpose,OLD.quote_grant_id,OLD.quote_revision,OLD.max_attempts,OLD.created_at)
    THEN RAISE EXCEPTION 'delivery input is immutable' USING ERRCODE = '23514'; END IF;
    IF NEW.sealed_notification IS DISTINCT FROM OLD.sealed_notification AND NEW.sealed_notification IS NOT NULL
    THEN RAISE EXCEPTION 'sealed notification may only be purged' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER document_deliveries_input_immutable BEFORE UPDATE OR DELETE ON document_deliveries FOR EACH ROW EXECUTE FUNCTION document_delivery_input_immutable();

CREATE TABLE document_artifact_requests (
    business_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    document_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, actor_id, idempotency_key),
    FOREIGN KEY (business_id, document_id, artifact_id) REFERENCES document_artifacts (business_id, document_id, id)
);
CREATE TRIGGER document_artifact_requests_immutable BEFORE UPDATE OR DELETE ON document_artifact_requests FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();
CREATE TABLE document_delivery_confirmations (
    business_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_hash TEXT NOT NULL CHECK (event_hash ~ '^[0-9a-f]{64}$'),
    document_id TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    provider_message_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('delivered_confirmed','bounced')),
    occurred_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, event_id),
    FOREIGN KEY (business_id, document_id, delivery_id) REFERENCES document_deliveries (business_id, document_id, id)
);
CREATE TRIGGER document_delivery_confirmations_immutable BEFORE UPDATE OR DELETE ON document_delivery_confirmations FOR EACH ROW EXECUTE FUNCTION document_delivery_immutable();

-- Row guards do not see TRUNCATE. Retention also applies to an empty table
-- and CASCADE, so protect the statement boundary explicitly.
CREATE TRIGGER document_artifacts_no_truncate BEFORE TRUNCATE ON document_artifacts FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_deliveries_no_truncate BEFORE TRUNCATE ON document_deliveries FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_attempts_no_truncate BEFORE TRUNCATE ON document_delivery_attempts FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_deadletters_no_truncate BEFORE TRUNCATE ON document_delivery_deadletters FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_events_no_truncate BEFORE TRUNCATE ON document_delivery_events FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_retry_requests_no_truncate BEFORE TRUNCATE ON document_delivery_retry_requests FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_artifact_requests_no_truncate BEFORE TRUNCATE ON document_artifact_requests FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE TRIGGER document_delivery_confirmations_no_truncate BEFORE TRUNCATE ON document_delivery_confirmations FOR EACH STATEMENT EXECUTE FUNCTION document_delivery_immutable();
CREATE FUNCTION document_delivery_attempt_retained() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL THEN
        RAISE EXCEPTION 'delivery attempt is retained' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id,NEW.delivery_id,NEW.ordinal,NEW.claim_version,NEW.lease_owner,NEW.dedupe_key,NEW.created_at)
       IS DISTINCT FROM
       (OLD.id,OLD.delivery_id,OLD.ordinal,OLD.claim_version,OLD.lease_owner,OLD.dedupe_key,OLD.created_at)
    THEN RAISE EXCEPTION 'delivery attempt input is immutable' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER document_delivery_attempts_retained BEFORE UPDATE OR DELETE ON document_delivery_attempts FOR EACH ROW EXECUTE FUNCTION document_delivery_attempt_retained();
