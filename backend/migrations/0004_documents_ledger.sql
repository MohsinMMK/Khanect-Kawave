-- Posted documents, journals, idempotency, audit. Posted ledger is immutable.

CREATE TABLE documents (
    id TEXT PRIMARY KEY,
    doc_type TEXT NOT NULL CHECK (
        doc_type IN (
            'supplier_purchase',
            'customer_purchase',
            'sale',
            'sale_return',
            'purchase_return',
            'customer_receipt',
            'supplier_payment',
            'customer_deposit',
            'supplier_advance',
            'cash_expense',
            'card_settlement',
            'inventory_adjustment',
            'opening_balance',
            'accountant_journal',
            'warranty_claim'
        )
    ),
    status TEXT NOT NULL CHECK (status IN ('draft', 'posted', 'reversed')),
    doc_number TEXT NOT NULL,
    period_id TEXT REFERENCES accounting_periods (id),
    party_id TEXT REFERENCES parties (id),
    originating_document_id TEXT REFERENCES documents (id),
    linked_document_id TEXT REFERENCES documents (id),
    reversed_by_document_id TEXT REFERENCES documents (id),
    currency TEXT NOT NULL DEFAULT 'QAR' CHECK (currency = 'QAR'),
    memo TEXT NOT NULL DEFAULT '',
    offset_amount NUMERIC(20, 2),
    posted_at TIMESTAMPTZ,
    posted_by_user_id TEXT REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    UNIQUE (doc_type, doc_number)
);

CREATE INDEX documents_party_id_idx ON documents (party_id);
CREATE INDEX documents_status_idx ON documents (status);
CREATE INDEX documents_originating_idx ON documents (originating_document_id);

CREATE TABLE document_lines (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    line_no INTEGER NOT NULL CHECK (line_no > 0),
    line_kind TEXT NOT NULL CHECK (
        line_kind IN (
            'device',
            'accessory',
            'service',
            'account',
            'settlement'
        )
    ),
    variant_id TEXT REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    service_id TEXT REFERENCES services (id),
    account_id TEXT REFERENCES accounts (id),
    quantity NUMERIC(20, 4) NOT NULL DEFAULT 0,
    unit_price NUMERIC(20, 2) NOT NULL DEFAULT 0,
    unit_cost NUMERIC(20, 2),
    line_amount NUMERIC(20, 2) NOT NULL DEFAULT 0,
    memo TEXT NOT NULL DEFAULT '',
    UNIQUE (document_id, line_no)
);

CREATE TABLE journals (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL UNIQUE REFERENCES documents (id),
    period_id TEXT NOT NULL REFERENCES accounting_periods (id),
    source TEXT NOT NULL,
    memo TEXT NOT NULL DEFAULT '',
    reversal_of_journal_id TEXT REFERENCES journals (id),
    posted_at TIMESTAMPTZ NOT NULL,
    posted_by_user_id TEXT NOT NULL REFERENCES users (id)
);

CREATE TABLE journal_lines (
    id TEXT PRIMARY KEY,
    journal_id TEXT NOT NULL REFERENCES journals (id),
    line_no INTEGER NOT NULL CHECK (line_no > 0),
    account_id TEXT NOT NULL REFERENCES accounts (id),
    party_id TEXT REFERENCES parties (id),
    debit_amount NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
    credit_amount NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
    memo TEXT NOT NULL DEFAULT '',
    UNIQUE (journal_id, line_no),
    CHECK (
        (debit_amount > 0 AND credit_amount = 0)
        OR (credit_amount > 0 AND debit_amount = 0)
    )
);

CREATE INDEX journal_lines_account_id_idx ON journal_lines (account_id);
CREATE INDEX journal_lines_party_id_idx ON journal_lines (party_id);

CREATE OR REPLACE FUNCTION forbid_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;

CREATE TRIGGER journals_no_update
    BEFORE UPDATE ON journals
    FOR EACH ROW
    EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER journals_no_delete
    BEFORE DELETE ON journals
    FOR EACH ROW
    EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER journal_lines_no_update
    BEFORE UPDATE ON journal_lines
    FOR EACH ROW
    EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER journal_lines_no_delete
    BEFORE DELETE ON journal_lines
    FOR EACH ROW
    EXECUTE FUNCTION forbid_ledger_mutation();

CREATE OR REPLACE FUNCTION forbid_posted_document_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('posted', 'reversed') THEN
            RAISE EXCEPTION 'posted documents are immutable';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.status IN ('posted', 'reversed') THEN
        RAISE EXCEPTION 'posted documents are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER documents_posted_guard
    BEFORE UPDATE OR DELETE ON documents
    FOR EACH ROW
    EXECUTE FUNCTION forbid_posted_document_mutation();

CREATE TABLE idempotency_keys (
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    request_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    journal_id TEXT REFERENCES journals (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_user_id, request_key)
);

CREATE TABLE audit_events (
    id TEXT PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id TEXT REFERENCES users (id),
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_events_occurred_at_idx ON audit_events (occurred_at DESC);
CREATE INDEX audit_events_entity_idx ON audit_events (entity_type, entity_id);
