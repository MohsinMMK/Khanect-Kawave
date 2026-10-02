-- Hot-path reads: document lists by type, till status, settlement/journal by document.

CREATE INDEX IF NOT EXISTS documents_type_posted_idx
    ON documents (doc_type, posted_at DESC NULLS LAST, created_at DESC);

CREATE INDEX IF NOT EXISTS documents_period_id_idx
    ON documents (period_id);

CREATE INDEX IF NOT EXISTS cash_sessions_status_opened_idx
    ON cash_sessions (status, opened_at DESC);

CREATE INDEX IF NOT EXISTS recorded_settlements_document_idx
    ON recorded_settlements (document_id);

CREATE INDEX IF NOT EXISTS journals_period_id_idx
    ON journals (period_id);
