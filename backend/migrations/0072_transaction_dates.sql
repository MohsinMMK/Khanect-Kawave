-- Effective business dates are distinct from actual recorded timestamps.
-- Existing rows/hashes/due snapshots remain untouched. Context is schema-local.
CREATE TABLE transaction_date_cursor (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    last_date DATE,
    last_sequence BIGINT NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
    admitted_txid BIGINT,
    admitted_date DATE,
    admitted_today DATE,
    admitted_sequence BIGINT,
    admitted_source TEXT CHECK (admitted_source IN ('explicit','server_today')),
    admitted_reason TEXT,
    admitted_actor TEXT REFERENCES users(id)
);

INSERT INTO transaction_date_cursor(singleton,last_date)
SELECT TRUE, MAX(economic_day) FROM (
    SELECT (posted_at AT TIME ZONE 'Asia/Qatar')::date AS economic_day FROM journals
    UNION ALL SELECT (occurred_at AT TIME ZONE 'Asia/Qatar')::date FROM stock_cost_events
    UNION ALL SELECT (created_at AT TIME ZONE 'Asia/Qatar')::date FROM allocations
    UNION ALL SELECT (created_at AT TIME ZONE 'Asia/Qatar')::date FROM recorded_settlements
    UNION ALL SELECT (opened_at AT TIME ZONE 'Asia/Qatar')::date FROM cash_sessions WHERE opening_cash <> 0
    UNION ALL SELECT (posted_at AT TIME ZONE 'Asia/Qatar')::date FROM documents
       WHERE status IN ('posted','reversed') AND doc_type IN (
       'supplier_purchase','customer_purchase','sale','sale_return','purchase_return',
       'customer_receipt','supplier_payment','customer_deposit','supplier_advance',
       'customer_deposit_refund','supplier_advance_refund','cash_expense','card_settlement',
       'inventory_adjustment','opening_balance','accountant_journal','reversal','sale_credit_note',
       'cash_movement','cash_variance','trade_in_offset')
) economic_history;

ALTER TABLE documents ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today')),
    ADD COLUMN backdate_reason TEXT;
ALTER TABLE journals ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today'));
ALTER TABLE stock_cost_events ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today'));
ALTER TABLE allocations ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today'));
ALTER TABLE recorded_settlements ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today'));
ALTER TABLE cash_sessions ADD COLUMN transaction_date DATE,
    ADD COLUMN transaction_sequence BIGINT,
    ADD COLUMN transaction_date_source TEXT CHECK (transaction_date_source IN ('explicit','server_today'));

CREATE INDEX documents_effective_date_idx ON documents(transaction_date,transaction_sequence);
CREATE INDEX journals_effective_date_idx ON journals(transaction_date,transaction_sequence);
CREATE INDEX stock_effective_date_idx ON stock_cost_events(transaction_date,transaction_sequence);

CREATE FUNCTION bind_economic_transaction_date() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c transaction_date_cursor%ROWTYPE;
        parent_date DATE; parent_sequence BIGINT; source_date DATE;
        period_start DATE; period_end DATE; period_status TEXT;
BEGIN
    -- Explicit operational exceptions. Drafts are not economic postings.
    IF TG_TABLE_NAME = 'documents' THEN
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status <> 'draft' OR NEW.status NOT IN ('posted','reversed') THEN RETURN NEW; END IF;
        END IF;
        IF NEW.status = 'draft' OR NEW.doc_type = 'warranty_claim' THEN RETURN NEW; END IF;
    ELSIF TG_TABLE_NAME = 'cash_sessions' THEN
        IF NEW.opening_cash = 0 THEN RETURN NEW; END IF;
    END IF;
    SELECT * INTO STRICT c FROM transaction_date_cursor WHERE singleton FOR UPDATE;
    IF c.admitted_txid IS DISTINCT FROM txid_current() OR c.admitted_date IS NULL
        OR c.admitted_actor IS NULL OR c.admitted_sequence IS NULL THEN
        RAISE EXCEPTION 'economic writer missing root transaction date admission' USING ERRCODE='23514';
    END IF;
    IF c.last_date IS NOT NULL AND c.admitted_date < c.last_date THEN
        RAISE EXCEPTION 'economic date precedes chronology watermark' USING ERRCODE='23514';
    END IF;
    IF c.admitted_date > (clock_timestamp() AT TIME ZONE 'Asia/Qatar')::date THEN
        RAISE EXCEPTION 'economic date is in the future' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME IN ('documents','journals') THEN
        SELECT starts_on,ends_on,status INTO period_start,period_end,period_status
            FROM accounting_periods WHERE id=NEW.period_id;
        IF period_status IS DISTINCT FROM 'open' OR c.admitted_date NOT BETWEEN period_start AND period_end THEN
            RAISE EXCEPTION 'transaction date requires a matching open accounting period' USING ERRCODE='23514';
        END IF;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
        IF NEW.posted_by_user_id IS DISTINCT FROM c.admitted_actor THEN
            RAISE EXCEPTION 'economic actor mismatch' USING ERRCODE='23514';
        END IF;
        IF NEW.originating_document_id IS NOT NULL THEN
            SELECT COALESCE(transaction_date,(posted_at AT TIME ZONE 'Asia/Qatar')::date)
                INTO source_date FROM documents WHERE id=NEW.originating_document_id;
            IF source_date > c.admitted_date THEN RAISE EXCEPTION 'transaction precedes origin' USING ERRCODE='23514'; END IF;
        END IF;
        NEW.backdate_reason := c.admitted_reason;
    ELSIF TG_TABLE_NAME IN ('journals','stock_cost_events','allocations','recorded_settlements') THEN
      IF NEW.document_id IS NOT NULL THEN
        SELECT transaction_date,transaction_sequence INTO parent_date,parent_sequence FROM documents WHERE id=NEW.document_id;
        IF parent_date IS DISTINCT FROM c.admitted_date OR parent_sequence IS DISTINCT FROM c.admitted_sequence THEN
            RAISE EXCEPTION 'economic child requires parent transaction date context' USING ERRCODE='23514';
        END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'allocations' THEN
        IF NEW.document_id IS NULL THEN RAISE EXCEPTION 'allocation requires dated command document' USING ERRCODE='23514'; END IF;
        SELECT MAX(COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE 'Asia/Qatar')::date)) INTO source_date
            FROM subledger_entries e JOIN documents d ON d.id=e.document_id
            WHERE e.id IN (NEW.source_entry_id,NEW.target_entry_id);
        IF source_date > c.admitted_date THEN RAISE EXCEPTION 'allocation precedes consumed source or target' USING ERRCODE='23514'; END IF;
    END IF;
    NEW.transaction_date := c.admitted_date;
    NEW.transaction_sequence := c.admitted_sequence;
    NEW.transaction_date_source := c.admitted_source;
    IF c.last_sequence < c.admitted_sequence THEN
        INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
        VALUES(gen_random_uuid()::text,c.admitted_actor,'transaction_date.post','economic_command',c.admitted_sequence::text,
            jsonb_build_object('transaction_date',c.admitted_date,'transaction_sequence',c.admitted_sequence,
                'transaction_date_source',c.admitted_source,'backdate_reason',c.admitted_reason));
    END IF;
    UPDATE transaction_date_cursor SET last_date=c.admitted_date,last_sequence=c.admitted_sequence WHERE singleton;
    RETURN NEW;
END;
$$;

CREATE TRIGGER documents_transaction_date BEFORE INSERT OR UPDATE OF status ON documents FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();
CREATE TRIGGER journals_transaction_date BEFORE INSERT ON journals FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();
CREATE TRIGGER stock_transaction_date BEFORE INSERT ON stock_cost_events FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();
CREATE TRIGGER allocations_transaction_date BEFORE INSERT ON allocations FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();
CREATE TRIGGER recorded_settlement_transaction_date BEFORE INSERT ON recorded_settlements FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();
CREATE TRIGGER cash_opening_transaction_date BEFORE INSERT ON cash_sessions FOR EACH ROW EXECUTE FUNCTION bind_economic_transaction_date();

-- Append-only economic events already have guards; date facts are never editable.
CREATE FUNCTION forbid_transaction_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'documents' THEN
        IF OLD.status = 'draft' AND NEW.status IN ('posted','reversed') THEN RETURN NEW; END IF;
    END IF;
    IF (NEW.transaction_date,NEW.transaction_sequence,NEW.transaction_date_source) IS DISTINCT FROM
       (OLD.transaction_date,OLD.transaction_sequence,OLD.transaction_date_source) THEN
        RAISE EXCEPTION 'transaction date facts are immutable' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
      IF NEW.backdate_reason IS DISTINCT FROM OLD.backdate_reason THEN
        RAISE EXCEPTION 'transaction date reason is immutable' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER documents_date_immutable BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();
CREATE TRIGGER journals_date_immutable BEFORE UPDATE ON journals FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();
CREATE TRIGGER stock_date_immutable BEFORE UPDATE ON stock_cost_events FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();
CREATE TRIGGER allocations_date_immutable BEFORE UPDATE ON allocations FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();
CREATE TRIGGER cash_date_immutable BEFORE UPDATE ON cash_sessions FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();

CREATE TRIGGER recorded_settlement_date_immutable BEFORE UPDATE ON recorded_settlements FOR EACH ROW EXECUTE FUNCTION forbid_transaction_date_change();

-- A new AR/AP/liability entry is a dated child, never an undated backdoor.
CREATE FUNCTION require_subledger_date_context() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c transaction_date_cursor%ROWTYPE; d documents%ROWTYPE;
BEGIN
    SELECT * INTO STRICT c FROM transaction_date_cursor WHERE singleton FOR UPDATE;
    SELECT * INTO STRICT d FROM documents WHERE id=NEW.document_id;
    IF c.admitted_txid IS DISTINCT FROM txid_current()
       OR d.transaction_date IS DISTINCT FROM c.admitted_date
       OR d.transaction_sequence IS DISTINCT FROM c.admitted_sequence THEN
        RAISE EXCEPTION 'subledger entry requires dated parent context' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER subledger_transaction_date BEFORE INSERT ON subledger_entries FOR EACH ROW EXECUTE FUNCTION require_subledger_date_context();
