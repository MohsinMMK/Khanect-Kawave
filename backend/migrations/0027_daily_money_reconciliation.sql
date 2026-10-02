-- Guided daily reconciliation, durable expense classification, and due-date snapshots.
-- These tables extend existing documents/subledger rows; they are not a second ledger.

CREATE TABLE expense_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts (id),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    updated_by_user_id TEXT REFERENCES users (id),
    CHECK (length(btrim(name)) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX expense_categories_name_unique
    ON expense_categories (lower(btrim(name)));

CREATE TABLE expense_document_categories (
    document_id TEXT PRIMARY KEY REFERENCES documents (id),
    category_id TEXT REFERENCES expense_categories (id),
    category_name_snapshot TEXT NOT NULL,
    account_id_snapshot TEXT NOT NULL REFERENCES accounts (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE subledger_entries
    ADD COLUMN payment_terms_days_snapshot INTEGER
        CHECK (payment_terms_days_snapshot IS NULL OR payment_terms_days_snapshot BETWEEN 0 AND 3650),
    ADD COLUMN due_on DATE;

-- Existing open rows predate durable terms snapshots. Capture their current effective policy once
-- during migration so later party/category edits cannot move their due dates.
UPDATE subledger_entries s
SET payment_terms_days_snapshot = CASE
        WHEN s.entry_kind = 'receivable' THEN
            COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
        WHEN s.entry_kind = 'payable' THEN
            COALESCE(p.supplier_payment_terms_days, 0)
        ELSE NULL
    END,
    due_on = CASE
        WHEN s.entry_kind = 'receivable' THEN
            (d.posted_at AT TIME ZONE 'UTC')::date
            + COALESCE(p.customer_payment_terms_days, cg.payment_terms_days, 0)
        WHEN s.entry_kind = 'payable' THEN
            (d.posted_at AT TIME ZONE 'UTC')::date
            + COALESCE(p.supplier_payment_terms_days, 0)
        ELSE NULL
    END
FROM parties p
LEFT JOIN customer_groups cg ON cg.id = p.customer_group_id,
documents d
WHERE p.id = s.party_id
  AND d.id = s.document_id
  AND s.entry_kind IN ('receivable', 'payable');

CREATE INDEX subledger_entries_due_queue_idx
    ON subledger_entries (entry_kind, due_on, created_at)
    WHERE open_amount > 0 AND entry_kind IN ('receivable', 'payable');
