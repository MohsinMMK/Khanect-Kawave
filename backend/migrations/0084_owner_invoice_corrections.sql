-- Owner corrections of a posted sale invoice (owner decisions 18 Oct 2026,
-- reserved 0084; the invoice date per O17 option 1). The owner may change the
-- customer, the invoice date, the due date and the customer reference/notes
-- of a posted sale nothing has been paid against or built on. Each change is
-- an immutable correction row (who, why, before and after) plus a new sealed
-- render revision; the issue snapshot, the first render snapshot and their
-- digests stay byte-for-byte. Amounts, lines, costs, the posting order,
-- numbering and accounts never change: only the party columns of the sale's
-- document, journal lines and subledger rows, the due date of its receivable
-- and, within the window between its neighbouring postings, the date of the
-- sale's document, journals, stock rows and bank-transfer settlements move,
-- and only inside the transaction that inserted the matching correction row
-- and named it in `khanect.document_correction`.

CREATE TABLE document_corrections (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    document_id TEXT NOT NULL REFERENCES documents(id),
    revision INTEGER NOT NULL CHECK (revision >= 2),
    corrected_by_user_id TEXT NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL CONSTRAINT document_corrections_reason_valid
        CHECK (char_length(reason) BETWEEN 1 AND 500 AND btrim(reason) <> ''),
    before_facts JSONB NOT NULL CHECK (jsonb_typeof(before_facts) = 'object'),
    after_facts JSONB NOT NULL CHECK (jsonb_typeof(after_facts) = 'object'),
    created_txid BIGINT NOT NULL DEFAULT txid_current(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT document_corrections_revision_unique UNIQUE (document_id, revision),
    CONSTRAINT document_corrections_changes CHECK (before_facts <> after_facts)
);

-- The latest revision is the invoice as it now reads; revision 1 is the
-- original `document_render_snapshots` row.
CREATE TABLE document_render_revisions (
    document_id TEXT NOT NULL REFERENCES document_render_snapshots(document_id),
    revision INTEGER NOT NULL CHECK (revision >= 2),
    correction_id TEXT NOT NULL UNIQUE REFERENCES document_corrections(id),
    render_document JSONB NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (document_id, revision),
    CONSTRAINT document_render_revisions_identity CHECK (
        render_document->>'document_id' = document_id
        AND render_document->'snapshot_version' = to_jsonb(revision))
);

-- The correction of `target_document` written by this transaction, if any.
CREATE FUNCTION active_document_correction(target_document TEXT)
RETURNS SETOF document_corrections LANGUAGE sql STABLE AS $$
    SELECT * FROM document_corrections
    WHERE id = NULLIF(current_setting('khanect.document_correction', true), '')
      AND document_id = target_document
      AND created_txid = txid_current();
$$;

-- A correction is the next revision of a sealed, posted sale, written now.
CREATE FUNCTION guard_document_correction_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest INTEGER;
BEGIN
    IF NEW.created_txid IS DISTINCT FROM txid_current() THEN
        RAISE EXCEPTION 'document correction must be written by its own transaction' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_render_snapshots r ON r.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale' AND d.status = 'posted'
    ) THEN
        RAISE EXCEPTION 'only a sealed posted sale can be corrected' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(MAX(revision), 1) INTO latest
        FROM document_corrections WHERE document_id = NEW.document_id;
    IF NEW.revision <> latest + 1 THEN
        RAISE EXCEPTION 'document correction must be the next revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER document_corrections_insert_guard BEFORE INSERT ON document_corrections
    FOR EACH ROW EXECUTE FUNCTION guard_document_correction_insert();
CREATE TRIGGER document_corrections_immutable BEFORE UPDATE OR DELETE ON document_corrections
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_corrections_no_truncate BEFORE TRUNCATE ON document_corrections
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- A revision belongs to the active correction of the same document.
CREATE FUNCTION guard_document_render_revision_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM active_document_correction(NEW.document_id) c
        WHERE c.id = NEW.correction_id AND c.revision = NEW.revision
    ) THEN
        RAISE EXCEPTION 'render revision requires its active correction' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER document_render_revisions_insert_guard BEFORE INSERT ON document_render_revisions
    FOR EACH ROW EXECUTE FUNCTION guard_document_render_revision_insert();
CREATE TRIGGER document_render_revisions_immutable BEFORE UPDATE OR DELETE ON document_render_revisions
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_render_revisions_no_truncate BEFORE TRUNCATE ON document_render_revisions
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- The dates a posted fact at `posting_sequence` may move to without passing
-- another posting: on or after the posting just before it, on or before the
-- posting just after it (else today), inside its open accounting period.
-- Sequence order is date order, so `anchor` (its current date) bounds each
-- index range. NULLs when the fact has no recorded date, sequence or open
-- period.
CREATE FUNCTION economic_date_window(
    posting_sequence BIGINT, anchor DATE, target_period TEXT,
    OUT earliest DATE, OUT latest DATE
) LANGUAGE plpgsql STABLE AS $$
DECLARE period_start DATE; period_end DATE; period_status TEXT;
        previous_date DATE; next_date DATE;
        today DATE := (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date;
BEGIN
    IF posting_sequence IS NULL OR anchor IS NULL OR target_period IS NULL THEN RETURN; END IF;
    SELECT starts_on, ends_on, status INTO period_start, period_end, period_status
        FROM accounting_periods WHERE id = target_period;
    IF period_status IS DISTINCT FROM 'open' THEN RETURN; END IF;
    SELECT MAX(day) INTO previous_date FROM (
        (SELECT transaction_date AS day FROM documents
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM journals
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM stock_cost_events
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        SELECT MAX(transaction_date) FROM cash_sessions WHERE transaction_sequence < posting_sequence
        UNION ALL
        SELECT MAX((posted_at AT TIME ZONE 'Asia/Qatar')::date) FROM journals
        WHERE transaction_sequence IS NULL
    ) prior;
    SELECT MIN(day) INTO next_date FROM (
        (SELECT transaction_date AS day FROM documents
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM journals
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM stock_cost_events
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        SELECT MIN(transaction_date) FROM cash_sessions WHERE transaction_sequence > posting_sequence
    ) later;
    earliest := GREATEST(period_start, previous_date);
    latest := LEAST(period_end, today, next_date);
    IF earliest > latest THEN earliest := NULL; latest := NULL; END IF;
END;
$$;

-- Date facts stay immutable (0072), except a corrected sale's document,
-- journals, stock rows and bank-transfer or on-account settlements, moved
-- exactly from the recorded before to after invoice date, with the posting
-- sequence kept, inside the sale's date window. Moving the latest posting
-- later also moves the chronology watermark, never lowering it.
CREATE OR REPLACE FUNCTION forbid_transaction_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c document_corrections%ROWTYPE; target_document TEXT; parent documents%ROWTYPE;
        bounds RECORD;
BEGIN
    IF TG_TABLE_NAME = 'documents' THEN
        IF OLD.status = 'draft' AND NEW.status IN ('posted','reversed') THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
      IF NEW.backdate_reason IS DISTINCT FROM OLD.backdate_reason THEN
        RAISE EXCEPTION 'transaction date reason is immutable' USING ERRCODE='23514';
      END IF;
    END IF;
    IF (NEW.transaction_date,NEW.transaction_sequence,NEW.transaction_date_source) IS NOT DISTINCT FROM
       (OLD.transaction_date,OLD.transaction_sequence,OLD.transaction_date_source) THEN
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
        target_document := OLD.id;
    ELSIF TG_TABLE_NAME IN ('journals','stock_cost_events') THEN
        target_document := OLD.document_id;
    ELSIF TG_TABLE_NAME = 'recorded_settlements'
          AND OLD.method IN ('bank_transfer','on_account') AND OLD.cash_session_id IS NULL THEN
        target_document := OLD.document_id;
    END IF;
    IF target_document IS NOT NULL THEN
        SELECT * INTO c FROM active_document_correction(target_document);
        IF FOUND THEN
            SELECT * INTO parent FROM documents WHERE id = target_document;
            SELECT * INTO bounds FROM economic_date_window(
                OLD.transaction_sequence, OLD.transaction_date, parent.period_id);
            IF OLD.transaction_date = (c.before_facts->>'invoice_date')::date
               AND NEW.transaction_date = (c.after_facts->>'invoice_date')::date
               AND NEW.transaction_sequence IS NOT DISTINCT FROM OLD.transaction_sequence
               AND OLD.transaction_sequence = parent.transaction_sequence
               AND NEW.transaction_date_source = 'explicit'
               AND NEW.transaction_date BETWEEN bounds.earliest AND bounds.latest THEN
                IF TG_TABLE_NAME = 'documents' THEN
                    UPDATE transaction_date_cursor
                    SET last_date = GREATEST(last_date, NEW.transaction_date) WHERE singleton;
                END IF;
                RETURN NEW;
            END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'transaction date facts are immutable' USING ERRCODE='23514';
END;
$$;

-- Journals stay immutable (0004), except the date of a corrected sale's
-- journals; `journals_date_immutable` checks the move itself.
CREATE FUNCTION guard_journal_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.document_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM active_document_correction(OLD.document_id))
       AND (to_jsonb(NEW) - ARRAY['transaction_date','transaction_date_source'])
           = (to_jsonb(OLD) - ARRAY['transaction_date','transaction_date_source']) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;

DROP TRIGGER journals_no_update ON journals;
CREATE TRIGGER journals_no_update
    BEFORE UPDATE ON journals
    FOR EACH ROW
    EXECUTE FUNCTION guard_journal_update();

-- Posted documents stay immutable, except the customer and the invoice date
-- of a sale under its active correction, moved exactly from the recorded
-- before to after facts; `documents_date_immutable` checks the date move.
CREATE OR REPLACE FUNCTION forbid_posted_document_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE c document_corrections%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('posted', 'reversed') THEN
            RAISE EXCEPTION 'posted documents are immutable';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.status IN ('posted', 'reversed') THEN
        IF OLD.status = 'posted' AND OLD.doc_type = 'sale' THEN
            SELECT * INTO c FROM active_document_correction(OLD.id);
            IF FOUND
               AND OLD.party_id IS NOT DISTINCT FROM c.before_facts->>'party_id'
               AND NEW.party_id IS NOT DISTINCT FROM c.after_facts->>'party_id'
               AND OLD.transaction_date IS NOT DISTINCT FROM (c.before_facts->>'invoice_date')::date
               AND NEW.transaction_date IS NOT DISTINCT FROM (c.after_facts->>'invoice_date')::date
               AND (to_jsonb(NEW) - ARRAY['party_id','transaction_date','transaction_date_source'])
                   = (to_jsonb(OLD) - ARRAY['party_id','transaction_date','transaction_date_source']) THEN
                RETURN NEW;
            END IF;
        END IF;
        RAISE EXCEPTION 'posted documents are immutable';
    END IF;
    RETURN NEW;
END;
$$;

-- Journal lines stay immutable, except the party of the corrected sale's
-- journal lines, moved exactly from the recorded before to after party.
CREATE FUNCTION guard_journal_line_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c document_corrections%ROWTYPE; target_document TEXT;
BEGIN
    SELECT document_id INTO target_document FROM journals WHERE id = OLD.journal_id;
    IF target_document IS NOT NULL THEN
        SELECT * INTO c FROM active_document_correction(target_document);
        IF FOUND
           AND OLD.party_id IS NOT NULL
           AND OLD.party_id = c.before_facts->>'party_id'
           AND NEW.party_id = c.after_facts->>'party_id'
           AND (to_jsonb(NEW) - 'party_id') = (to_jsonb(OLD) - 'party_id') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;

DROP TRIGGER journal_lines_no_update ON journal_lines;
CREATE TRIGGER journal_lines_no_update
    BEFORE UPDATE ON journal_lines
    FOR EACH ROW
    EXECUTE FUNCTION guard_journal_line_update();

-- Receivable/payable rows: allocations and reversals move only open_amount.
-- The party and due terms move only under the document's active correction,
-- to exactly the recorded after facts.
ALTER TABLE subledger_entries
    DROP CONSTRAINT subledger_entries_payment_terms_snapshot_source_check;
ALTER TABLE subledger_entries
    ADD CONSTRAINT subledger_entries_payment_terms_snapshot_source_check
    CHECK (payment_terms_snapshot_source IN (
        'captured_at_posting','legacy_unknown','accepted_quote_revision','invoice_override',
        'owner_correction'
    ));

CREATE FUNCTION guard_subledger_entry_update() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c document_corrections%ROWTYPE;
BEGIN
    IF (to_jsonb(NEW) - 'open_amount') = (to_jsonb(OLD) - 'open_amount') THEN
        RETURN NEW;
    END IF;
    SELECT * INTO c FROM active_document_correction(OLD.document_id);
    IF FOUND
       AND OLD.entry_kind = 'receivable'
       AND NEW.open_amount = OLD.open_amount
       AND OLD.party_id = c.before_facts->>'party_id'
       AND NEW.party_id = c.after_facts->>'party_id'
       AND NEW.due_on IS NOT DISTINCT FROM (c.after_facts->>'due_on')::date
       AND (NEW.due_on IS NOT DISTINCT FROM OLD.due_on
            OR NEW.payment_terms_snapshot_source = 'owner_correction')
       AND (to_jsonb(NEW) - ARRAY['party_id','due_on','payment_terms_days_snapshot',
                                  'payment_terms_snapshot_source'])
           = (to_jsonb(OLD) - ARRAY['party_id','due_on','payment_terms_days_snapshot',
                                    'payment_terms_snapshot_source']) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'subledger entry facts are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER subledger_entries_facts_guard BEFORE UPDATE ON subledger_entries
    FOR EACH ROW EXECUTE FUNCTION guard_subledger_entry_update();

-- The customer name the invoice now reads with: the latest corrected
-- revision, else the name recorded at issue. NULL for unsealed documents, so
-- registers keep their current-profile fallback.
CREATE FUNCTION document_recorded_customer_name(target_document TEXT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM document_render_revisions rv WHERE rv.document_id = target_document)
        THEN (SELECT rv.render_document->'customer'->>'name' FROM document_render_revisions rv
              WHERE rv.document_id = target_document ORDER BY rv.revision DESC LIMIT 1)
        ELSE (SELECT i.customer->>'name' FROM document_issue_snapshots i
              WHERE i.document_id = target_document)
    END;
$$;
