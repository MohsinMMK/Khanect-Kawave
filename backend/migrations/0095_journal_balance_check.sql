-- Journal balance backstop (BE-1). Every posting path already checks that a
-- journal's debits equal its credits before it inserts lines
-- (`ledger::merge_balanced_lines`, `posting::validate_balanced_lines`). This
-- adds the same rule in the database so a future path that skips the check
-- cannot commit an unbalanced journal.
--
-- The trigger is a deferred constraint trigger: it runs at commit, after all
-- of a journal's lines are inserted, and checks only journals the
-- transaction wrote lines for. Existing rows are not rescanned, so legacy
-- data, opening balances, reversals and backfills keep working; journals
-- with no lines (zero-effect posts) never fire it. Posted lines are already
-- immutable (0004, 0084 allows only a party_id update), so INSERT is the
-- real case; the amount and journal columns are listed for completeness.
-- The (journal_id, line_no) unique index serves the per-journal sum.

CREATE OR REPLACE FUNCTION check_journal_balanced()
RETURNS TRIGGER AS $$
DECLARE
    total_debit NUMERIC;
    total_credit NUMERIC;
BEGIN
    -- A party re-link (0084) leaves the amounts alone: skip it, so a legacy
    -- journal that never balanced can still have its party corrected.
    IF TG_OP = 'UPDATE'
        AND NEW.journal_id = OLD.journal_id
        AND NEW.debit_amount IS NOT DISTINCT FROM OLD.debit_amount
        AND NEW.credit_amount IS NOT DISTINCT FROM OLD.credit_amount THEN
        RETURN NULL;
    END IF;
    SELECT COALESCE(SUM(debit_amount), 0), COALESCE(SUM(credit_amount), 0)
    INTO total_debit, total_credit
    FROM journal_lines
    WHERE journal_id = NEW.journal_id;
    IF total_debit <> total_credit THEN
        RAISE EXCEPTION 'journal % does not balance', NEW.journal_id
            USING ERRCODE = '23514',
                  CONSTRAINT = 'journal_lines_balanced';
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_lines_balanced
    -- No `UPDATE OF` column list: a column named there blocks
    -- `ALTER COLUMN ... TYPE`, which the money-scale change (0092) runs on
    -- journal_lines when a shop's currency is set. The function skips
    -- updates that leave the amounts and journal unchanged.
    AFTER INSERT OR UPDATE ON journal_lines
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION check_journal_balanced();
