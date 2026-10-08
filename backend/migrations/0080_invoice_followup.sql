-- Invoice redesign round 2, lane R2-BB (reserved 0080). Payment-state register
-- filter support, staff payment reminders and public invoice share links.
-- No existing row is changed; no stock, ledger, receivable or snapshot write.

-- Open-receivable lookup by document for the register payment_state filter
-- (EXISTS predicate evaluated before OFFSET/LIMIT).
CREATE INDEX subledger_entries_open_receivable_document_idx
    ON subledger_entries (document_id)
    WHERE entry_kind = 'receivable' AND open_amount > 0;

-- One row per staff reminder request. The email itself is a document delivery
-- (purpose 'reminder') with the invoice PDF attached; the text is frozen here
-- and the dispatch guard re-checks the live outstanding amount before sending.
CREATE TABLE invoice_payment_reminders (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    business_id TEXT NOT NULL CHECK (length(business_id) BETWEEN 1 AND 128),
    document_id TEXT NOT NULL REFERENCES documents(id),
    delivery_id TEXT NOT NULL UNIQUE REFERENCES document_deliveries(id),
    recipient_email TEXT NOT NULL
        CONSTRAINT invoice_payment_reminders_recipient_length
        CHECK (length(recipient_email) BETWEEN 3 AND 254 AND recipient_email = lower(recipient_email)),
    staff_message TEXT CONSTRAINT invoice_payment_reminders_message_length
        CHECK (staff_message IS NULL OR (char_length(staff_message) BETWEEN 1 AND 1000 AND btrim(staff_message) <> '')),
    subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 256),
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
    outstanding_amount NUMERIC(20, 2) NOT NULL CHECK (outstanding_amount > 0),
    due_on DATE,
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT invoice_payment_reminders_creator_key_unique UNIQUE (created_by_user_id, idempotency_key)
);

CREATE INDEX invoice_payment_reminders_document_idx
    ON invoice_payment_reminders (document_id, created_at DESC);
CREATE INDEX invoice_payment_reminders_rate_idx
    ON invoice_payment_reminders (document_id, recipient_email, created_at DESC);

CREATE FUNCTION protect_invoice_followup_fact() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'invoice follow-up record is immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invoice_payment_reminders_immutable BEFORE UPDATE OR DELETE ON invoice_payment_reminders
FOR EACH ROW EXECUTE FUNCTION protect_invoice_followup_fact();
CREATE TRIGGER invoice_payment_reminders_no_truncate BEFORE TRUNCATE ON invoice_payment_reminders
FOR EACH STATEMENT EXECUTE FUNCTION protect_invoice_followup_fact();

-- Public invoice links mirror the quote grant design: only the SHA-256 of an
-- OS-random 256-bit bearer secret is stored; the raw secret is returned once in
-- a fragment URL and never persisted, logged or audited. Each link is bound to
-- one business, one posted sale and its frozen render snapshot digest.
CREATE TABLE invoice_share_links (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    business_id TEXT NOT NULL CHECK (length(business_id) BETWEEN 1 AND 128),
    document_id TEXT NOT NULL REFERENCES documents(id),
    snapshot_version INTEGER NOT NULL CHECK (snapshot_version >= 0),
    render_document_sha256 TEXT NOT NULL CHECK (render_document_sha256 ~ '^[0-9a-f]{64}$'),
    expires_at TIMESTAMPTZ NOT NULL,
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    revoked_at TIMESTAMPTZ,
    revoked_by_user_id TEXT REFERENCES users(id),
    first_viewed_at TIMESTAMPTZ,
    last_viewed_at TIMESTAMPTZ,
    view_count INTEGER NOT NULL DEFAULT 0 CHECK (view_count >= 0),
    last_downloaded_at TIMESTAMPTZ,
    download_count INTEGER NOT NULL DEFAULT 0 CHECK (download_count >= 0),
    CONSTRAINT invoice_share_links_creator_key_unique UNIQUE (created_by_user_id, idempotency_key),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '91 days'),
    CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL)),
    CHECK ((view_count = 0) = (first_viewed_at IS NULL)),
    CHECK ((first_viewed_at IS NULL) = (last_viewed_at IS NULL)),
    CHECK ((download_count = 0) = (last_downloaded_at IS NULL))
);

CREATE INDEX invoice_share_links_document_idx
    ON invoice_share_links (document_id, created_at DESC);

-- Ordinary SQL guard (not protection from a privileged administrator): links
-- are revoked, never deleted; identity, binding and expiry never change;
-- revocation cannot be undone; view/download counters only advance.
CREATE FUNCTION guard_invoice_share_link() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice share links are revoked, never deleted' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.token_hash, NEW.business_id, NEW.document_id, NEW.snapshot_version,
        NEW.render_document_sha256, NEW.expires_at, NEW.created_by_user_id,
        NEW.idempotency_key, NEW.request_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.token_hash, OLD.business_id, OLD.document_id, OLD.snapshot_version,
        OLD.render_document_sha256, OLD.expires_at, OLD.created_by_user_id,
        OLD.idempotency_key, OLD.request_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'invoice share link identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.revoked_at IS NOT NULL
       AND (NEW.revoked_at, NEW.revoked_by_user_id) IS DISTINCT FROM (OLD.revoked_at, OLD.revoked_by_user_id) THEN
        RAISE EXCEPTION 'invoice share link revocation is final' USING ERRCODE = '23514';
    END IF;
    IF NEW.view_count < OLD.view_count OR NEW.download_count < OLD.download_count
       OR NEW.first_viewed_at IS DISTINCT FROM COALESCE(OLD.first_viewed_at, NEW.first_viewed_at) THEN
        RAISE EXCEPTION 'invoice share link counters only advance' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invoice_share_links_guard BEFORE UPDATE OR DELETE ON invoice_share_links
FOR EACH ROW EXECUTE FUNCTION guard_invoice_share_link();
CREATE TRIGGER invoice_share_links_no_truncate BEFORE TRUNCATE ON invoice_share_links
FOR EACH STATEMENT EXECUTE FUNCTION protect_invoice_followup_fact();
