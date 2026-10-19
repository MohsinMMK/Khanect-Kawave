-- Owner invoice corrections (INV-4) and retry-safe party notes (S4).
--
-- 1. An owner correction that moves an invoice's date shifts its due date by
--    the same number of days and keeps the recorded terms source. 0084's
--    subledger guard only accepted a changed due date with the
--    `owner_correction` source, so the move was refused. The replacement keeps
--    every 0084 rule and also accepts an unchanged terms source and days when
--    the due date moves by exactly the corrected invoice-date shift. Any other
--    due-date change with the source unchanged is still refused.
CREATE OR REPLACE FUNCTION guard_subledger_entry_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c document_corrections%ROWTYPE;
BEGIN
    IF (to_jsonb(NEW) - 'open_amount') = (to_jsonb(OLD) - 'open_amount') THEN RETURN NEW; END IF;
    SELECT * INTO c FROM active_document_correction(OLD.document_id);
    IF FOUND AND OLD.entry_kind = 'receivable' AND NEW.open_amount = OLD.open_amount
       AND OLD.party_id = c.before_facts->>'party_id' AND NEW.party_id = c.after_facts->>'party_id'
       AND NEW.due_on IS NOT DISTINCT FROM (c.after_facts->>'due_on')::date
       AND (NEW.due_on IS NOT DISTINCT FROM OLD.due_on
            OR NEW.payment_terms_snapshot_source = 'owner_correction'
            OR (NEW.payment_terms_snapshot_source IS NOT DISTINCT FROM OLD.payment_terms_snapshot_source
                AND NEW.payment_terms_days_snapshot IS NOT DISTINCT FROM OLD.payment_terms_days_snapshot
                AND OLD.due_on IS NOT NULL AND NEW.due_on IS NOT NULL
                AND (c.before_facts->>'invoice_date') IS NOT NULL
                AND (c.after_facts->>'invoice_date') IS NOT NULL
                AND NEW.due_on - OLD.due_on
                    = (c.after_facts->>'invoice_date')::date - (c.before_facts->>'invoice_date')::date))
       AND (to_jsonb(NEW) - ARRAY['party_id','due_on','payment_terms_days_snapshot','payment_terms_snapshot_source'])
           = (to_jsonb(OLD) - ARRAY['party_id','due_on','payment_terms_days_snapshot','payment_terms_snapshot_source']) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'subledger entry facts are immutable' USING ERRCODE = '23514';
END; $$;

-- 2. A staff note is created once per request key: a retry with the same key
--    and the same note returns the saved note instead of adding a copy.
--    Existing notes keep NULL; no backfill.
ALTER TABLE party_notes
    ADD COLUMN idempotency_key TEXT
        CONSTRAINT party_notes_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    ADD COLUMN request_hash TEXT,
    ADD CONSTRAINT party_notes_idempotency_facts
        CHECK ((idempotency_key IS NULL) = (request_hash IS NULL));

CREATE UNIQUE INDEX party_notes_author_idempotency_key
    ON party_notes (created_by_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Folds in 0086 and also keeps the request key and hash immutable.
CREATE OR REPLACE FUNCTION guard_party_note() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed party notes are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id OR NEW.party_id <> OLD.party_id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
        RAISE EXCEPTION 'party note identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF (NEW.body <> OLD.body OR NEW.follow_up_on IS DISTINCT FROM OLD.follow_up_on)
       AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at THEN
        RAISE EXCEPTION 'party note edits must record who edited and when' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
