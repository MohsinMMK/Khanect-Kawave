-- Stock/cost events, AR/AP/deposit/advance, cash sessions, card settlements, warranties.
-- No PAN storage. Card/cash clearing stay separate. Return hold is not cost recognition.

CREATE TABLE stock_cost_events (
    id TEXT PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL,
    variant_id TEXT NOT NULL REFERENCES variants (id),
    device_id TEXT REFERENCES devices (id),
    quantity NUMERIC(20, 4) NOT NULL,
    unit_cost NUMERIC(20, 2) NOT NULL,
    value_amount NUMERIC(20, 2) NOT NULL,
    event_kind TEXT NOT NULL CHECK (
        event_kind IN (
            'receipt',
            'sale',
            'return_in',
            'return_out',
            'adjustment',
            'opening'
        )
    ),
    document_id TEXT REFERENCES documents (id),
    journal_id TEXT REFERENCES journals (id),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (
        (device_id IS NOT NULL AND quantity IN (1, -1))
        OR device_id IS NULL
    )
);

CREATE INDEX stock_cost_events_variant_idx ON stock_cost_events (variant_id, occurred_at);
CREATE INDEX stock_cost_events_device_idx ON stock_cost_events (device_id);

CREATE TABLE subledger_entries (
    id TEXT PRIMARY KEY,
    party_id TEXT NOT NULL REFERENCES parties (id),
    entry_kind TEXT NOT NULL CHECK (
        entry_kind IN (
            'receivable',
            'payable',
            'customer_deposit',
            'supplier_advance'
        )
    ),
    document_id TEXT NOT NULL REFERENCES documents (id),
    journal_id TEXT REFERENCES journals (id),
    amount NUMERIC(20, 2) NOT NULL,
    open_amount NUMERIC(20, 2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (amount <> 0),
    CHECK (
        (amount > 0 AND open_amount >= 0 AND open_amount <= amount)
        OR (amount < 0 AND open_amount <= 0 AND open_amount >= amount)
    )
);

CREATE INDEX subledger_entries_party_idx ON subledger_entries (party_id, entry_kind);

CREATE TABLE allocations (
    id TEXT PRIMARY KEY,
    source_entry_id TEXT NOT NULL REFERENCES subledger_entries (id),
    target_entry_id TEXT NOT NULL REFERENCES subledger_entries (id),
    amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
    document_id TEXT REFERENCES documents (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (source_entry_id <> target_entry_id)
);

CREATE TABLE cash_sessions (
    id TEXT PRIMARY KEY,
    opened_by_user_id TEXT NOT NULL REFERENCES users (id),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at TIMESTAMPTZ,
    closed_by_user_id TEXT REFERENCES users (id),
    opening_cash NUMERIC(20, 2) NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'closed'))
);

-- Standalone terminal payments: reference only. Never store PAN or charge a provider.
CREATE TABLE recorded_settlements (
    id TEXT PRIMARY KEY,
    document_id TEXT REFERENCES documents (id),
    method TEXT NOT NULL CHECK (
        method IN ('cash', 'card_terminal', 'bank_transfer', 'on_account')
    ),
    amount NUMERIC(20, 2) NOT NULL CHECK (amount > 0),
    terminal_reference TEXT,
    memo TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

CREATE TABLE card_settlements (
    id TEXT PRIMARY KEY,
    document_id TEXT REFERENCES documents (id),
    journal_id TEXT REFERENCES journals (id),
    clearing_amount NUMERIC(20, 2) NOT NULL CHECK (clearing_amount > 0),
    fee_amount NUMERIC(20, 2) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    bank_amount NUMERIC(20, 2) NOT NULL,
    terminal_reference TEXT,
    status TEXT NOT NULL CHECK (
        status IN ('pending', 'confirmed', 'failed', 'reconciled')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id),
    CHECK (bank_amount + fee_amount = clearing_amount)
);

CREATE TABLE warranty_policies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    duration_days INTEGER CHECK (duration_days IS NULL OR duration_days >= 0),
    coverage_text TEXT NOT NULL DEFAULT '',
    not_legal_guidance BOOLEAN NOT NULL DEFAULT TRUE
        CHECK (not_legal_guidance = TRUE),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT REFERENCES users (id)
);

CREATE TABLE device_warranties (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices (id),
    policy_id TEXT REFERENCES warranty_policies (id),
    sale_document_id TEXT REFERENCES documents (id),
    starts_on DATE,
    ends_on DATE,
    coverage_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (
        status IN ('none', 'active', 'expired', 'voided')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX device_warranties_device_idx ON device_warranties (device_id);
