-- Authoritative customer credit limits and immutable per-invoice override evidence.

ALTER TABLE customer_groups
    ADD COLUMN credit_limit NUMERIC(20, 2)
        CHECK (credit_limit IS NULL OR credit_limit >= 0);

ALTER TABLE parties
    ADD COLUMN customer_credit_limit NUMERIC(20, 2)
        CHECK (customer_credit_limit IS NULL OR customer_credit_limit >= 0);

CREATE TABLE credit_limit_overrides (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL UNIQUE REFERENCES documents (id),
    party_id TEXT NOT NULL REFERENCES parties (id),
    actor_user_id TEXT NOT NULL REFERENCES users (id),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
    credit_limit NUMERIC(20, 2) NOT NULL CHECK (credit_limit >= 0),
    open_exposure NUMERIC(20, 2) NOT NULL CHECK (open_exposure >= 0),
    proposed_on_account NUMERIC(20, 2) NOT NULL CHECK (proposed_on_account > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX subledger_entries_credit_exposure_idx
    ON subledger_entries (party_id, entry_kind)
    WHERE entry_kind = 'receivable' AND open_amount > 0;
CREATE INDEX subledger_entries_receivable_due_idx
    ON subledger_entries (party_id, due_on)
    WHERE entry_kind = 'receivable' AND open_amount > 0;
