-- Stage 2 operations: cash movements, claims, reversal docs, session linkage.
-- Posted journals/documents stay immutable. Reversal is a new linked document.

ALTER TABLE documents DROP CONSTRAINT documents_doc_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_doc_type_check CHECK (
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
        'customer_deposit_refund',
        'supplier_advance_refund',
        'cash_expense',
        'card_settlement',
        'inventory_adjustment',
        'opening_balance',
        'accountant_journal',
        'trade_in_offset',
        'warranty_claim',
        'reversal',
        'cash_movement',
        'cash_variance'
    )
);

ALTER TABLE idempotency_keys
    ADD COLUMN document_id TEXT REFERENCES documents (id);

ALTER TABLE cash_sessions
    ADD COLUMN counted_cash NUMERIC(20, 2),
    ADD COLUMN expected_cash NUMERIC(20, 2),
    ADD COLUMN variance_amount NUMERIC(20, 2),
    ADD COLUMN variance_document_id TEXT REFERENCES documents (id),
    ADD COLUMN notes TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX cash_sessions_one_open
    ON cash_sessions ((TRUE))
    WHERE status = 'open';

CREATE TABLE cash_session_movements (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES cash_sessions (id),
    movement_kind TEXT NOT NULL CHECK (movement_kind IN ('in', 'out')),
    amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
    document_id TEXT REFERENCES documents (id),
    journal_id TEXT REFERENCES journals (id),
    memo TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

ALTER TABLE recorded_settlements
    ADD COLUMN cash_session_id TEXT REFERENCES cash_sessions (id);

CREATE INDEX recorded_settlements_session_idx
    ON recorded_settlements (cash_session_id);

CREATE TABLE warranty_claims (
    id TEXT PRIMARY KEY,
    warranty_id TEXT NOT NULL REFERENCES device_warranties (id),
    document_id TEXT REFERENCES documents (id),
    status TEXT NOT NULL CHECK (status IN ('open', 'noted', 'closed')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

CREATE INDEX warranty_claims_warranty_idx ON warranty_claims (warranty_id);

CREATE INDEX stock_cost_events_document_idx ON stock_cost_events (document_id);
CREATE INDEX allocations_document_idx ON allocations (document_id);
CREATE INDEX subledger_entries_document_idx ON subledger_entries (document_id);
