-- Correct the initial Phase 8 legacy backfill without erasing terms captured by
-- real postings after migration 0027 was installed.

ALTER TABLE subledger_entries
    ADD COLUMN payment_terms_snapshot_source TEXT
        CHECK (payment_terms_snapshot_source IN ('captured_at_posting', 'legacy_unknown'));

-- Rows created before migration 0027 cannot truthfully claim that the then-current
-- party policy was captured when the document posted. Keep their due date unknown.
UPDATE subledger_entries s
SET payment_terms_days_snapshot = NULL,
    due_on = NULL,
    payment_terms_snapshot_source = 'legacy_unknown'
WHERE s.entry_kind IN ('receivable', 'payable')
  AND s.created_at < (
      SELECT installed_on FROM _sqlx_migrations WHERE version = 27
  );

-- Genuine AR/AP rows written after 0027 already captured terms in insert_entry.
UPDATE subledger_entries s
SET payment_terms_snapshot_source = CASE
        WHEN payment_terms_days_snapshot IS NULL THEN 'legacy_unknown'
        ELSE 'captured_at_posting'
    END
WHERE s.entry_kind IN ('receivable', 'payable')
  AND payment_terms_snapshot_source IS NULL;

CREATE INDEX subledger_entries_due_provenance_idx
    ON subledger_entries (payment_terms_snapshot_source, entry_kind)
    WHERE entry_kind IN ('receivable', 'payable');
