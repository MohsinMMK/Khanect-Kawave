-- Owner/accountant monetary allowances. Drafts never post stock or money.
ALTER TABLE documents DROP CONSTRAINT documents_doc_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_doc_type_check CHECK (
    doc_type IN ('supplier_purchase','customer_purchase','sale','sale_return','purchase_return',
      'customer_receipt','supplier_payment','customer_deposit','supplier_advance',
      'customer_deposit_refund','supplier_advance_refund','cash_expense','card_settlement',
      'inventory_adjustment','opening_balance','accountant_journal','trade_in_offset',
      'warranty_claim','reversal','cash_movement','cash_variance','sale_credit_note')
);

CREATE TABLE sale_credit_notes (
    id TEXT PRIMARY KEY,
    original_sale_id TEXT NOT NULL REFERENCES documents(id),
    party_id TEXT NOT NULL REFERENCES parties(id),
    period_id TEXT NOT NULL REFERENCES accounting_periods(id),
    disposition TEXT NOT NULL CHECK (disposition IN ('reduce_receivable','customer_credit')),
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
    amount NUMERIC(20,2) NOT NULL CHECK (amount>0),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','cancelled')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
    issued_document_id TEXT UNIQUE REFERENCES documents(id),
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((status='issued')=(issued_document_id IS NOT NULL))
);
CREATE INDEX sale_credit_notes_original_idx ON sale_credit_notes(original_sale_id,status);

CREATE TABLE sale_credit_note_lines (
    credit_note_id TEXT NOT NULL REFERENCES sale_credit_notes(id),
    original_line_no INTEGER NOT NULL CHECK (original_line_no>0),
    amount NUMERIC(20,2) NOT NULL CHECK (amount>0),
    original_net_amount NUMERIC(20,2) NOT NULL CHECK (original_net_amount>0),
    line_snapshot JSONB NOT NULL,
    PRIMARY KEY (credit_note_id,original_line_no),
    CHECK (amount<=original_net_amount)
);

CREATE TABLE sale_credit_note_commands (
    actor_user_id TEXT NOT NULL REFERENCES users(id),
    operation TEXT NOT NULL CHECK (operation IN ('create','issue','cancel')),
    idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL CHECK (char_length(request_hash)=64),
    credit_note_id TEXT NOT NULL REFERENCES sale_credit_notes(id),
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(actor_user_id,operation,idempotency_key)
);

CREATE FUNCTION s4_guard_credit_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'credit history cannot be deleted'; END IF;
    IF TG_TABLE_NAME='sale_credit_notes' THEN
        IF OLD.status<>'draft' OR NEW.status NOT IN ('issued','cancelled')
           OR NEW.version<>OLD.version+1
           OR (to_jsonb(NEW)-ARRAY['status','version','issued_document_id','updated_at'])
              IS DISTINCT FROM
              (to_jsonb(OLD)-ARRAY['status','version','issued_document_id','updated_at']) THEN
            RAISE EXCEPTION 'invalid credit note transition';
        END IF;
    ELSE RAISE EXCEPTION 'credit facts are immutable';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER sale_credit_notes_history BEFORE UPDATE OR DELETE ON sale_credit_notes
    FOR EACH ROW EXECUTE FUNCTION s4_guard_credit_history();
CREATE TRIGGER sale_credit_note_lines_history BEFORE UPDATE OR DELETE ON sale_credit_note_lines
    FOR EACH ROW EXECUTE FUNCTION s4_guard_credit_history();
CREATE TRIGGER sale_credit_note_commands_history BEFORE UPDATE OR DELETE ON sale_credit_note_commands
    FOR EACH ROW EXECUTE FUNCTION s4_guard_credit_history();

CREATE FUNCTION s4_guard_credit_line_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE note_status TEXT;
BEGIN
    SELECT status INTO note_status FROM sale_credit_notes WHERE id=NEW.credit_note_id FOR SHARE;
    IF note_status IS DISTINCT FROM 'draft' THEN
        RAISE EXCEPTION 'lines may only be inserted into a draft credit note';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER sale_credit_note_lines_draft_insert BEFORE INSERT ON sale_credit_note_lines
    FOR EACH ROW EXECUTE FUNCTION s4_guard_credit_line_insert();

CREATE FUNCTION s4_check_credit_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE note_id TEXT; note_amount NUMERIC; line_amount NUMERIC;
BEGIN
    IF TG_TABLE_NAME='sale_credit_notes' THEN note_id:=NEW.id;
    ELSE note_id:=NEW.credit_note_id;
    END IF;
    SELECT amount INTO note_amount FROM sale_credit_notes WHERE id=note_id;
    SELECT COALESCE(SUM(amount),0) INTO line_amount FROM sale_credit_note_lines
        WHERE credit_note_id=note_id;
    IF note_amount IS DISTINCT FROM line_amount THEN
        RAISE EXCEPTION 'credit total must equal recorded line amounts';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER sale_credit_notes_total
    AFTER INSERT OR UPDATE ON sale_credit_notes DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION s4_check_credit_total();
CREATE CONSTRAINT TRIGGER sale_credit_note_lines_total
    AFTER INSERT ON sale_credit_note_lines DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION s4_check_credit_total();

CREATE FUNCTION s4_reject_credit_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'credit history cannot be truncated'; END;
$$;
CREATE TRIGGER sale_credit_notes_no_truncate BEFORE TRUNCATE ON sale_credit_notes
    FOR EACH STATEMENT EXECUTE FUNCTION s4_reject_credit_truncate();
CREATE TRIGGER sale_credit_note_lines_no_truncate BEFORE TRUNCATE ON sale_credit_note_lines
    FOR EACH STATEMENT EXECUTE FUNCTION s4_reject_credit_truncate();
CREATE TRIGGER sale_credit_note_commands_no_truncate BEFORE TRUNCATE ON sale_credit_note_commands
    FOR EACH STATEMENT EXECUTE FUNCTION s4_reject_credit_truncate();
