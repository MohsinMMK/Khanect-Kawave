-- Accepted offer terms are immutable commercial evidence, not current policy.
ALTER TABLE subledger_entries
    DROP CONSTRAINT subledger_entries_payment_terms_snapshot_source_check;
ALTER TABLE subledger_entries
    ADD CONSTRAINT subledger_entries_payment_terms_snapshot_source_check
    CHECK (payment_terms_snapshot_source IN (
        'captured_at_posting','legacy_unknown','accepted_quote_revision'
    ));
