-- Day close for table service (café step P4, owner decision D4 of
-- 2 December 2026).
--
-- 1. Tips owed to staff (0122) are paid out from the till. A payout is a till
--    movement of its own kind: it debits Tips owed to staff and credits Cash,
--    and the till's expected cash counts it as cash out.
-- 2. Closing a till freezes its Z report: what the shift sold, how it was
--    paid, returns, cancellations, service charge, tips and the cash count.
--    The report is written once inside the close transaction and never
--    changes, so a later cancellation or reversal never rewrites a printed Z.
--    Tills closed before this migration have no report.

ALTER TABLE cash_session_movements
    DROP CONSTRAINT cash_session_movements_movement_kind_check,
    ADD CONSTRAINT cash_session_movements_movement_kind_check
        CHECK (movement_kind IN ('in', 'out', 'tip_payout'));

CREATE TABLE cash_session_z_reports (
    session_id TEXT PRIMARY KEY REFERENCES cash_sessions(id),
    z_number INTEGER NOT NULL CONSTRAINT cash_session_z_reports_number_positive
        CHECK (z_number > 0),
    report JSONB NOT NULL CONSTRAINT cash_session_z_reports_report_object
        CHECK (jsonb_typeof(report) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT cash_session_z_reports_number_unique UNIQUE (z_number)
);

-- Only a till being closed in this transaction may receive its report.
CREATE FUNCTION guard_cash_session_z_reports() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM cash_sessions
        WHERE id = NEW.session_id AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'a Z report is only written for a closed till' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER cash_session_z_reports_insert_guard
    BEFORE INSERT ON cash_session_z_reports
    FOR EACH ROW EXECUTE FUNCTION guard_cash_session_z_reports();
CREATE TRIGGER cash_session_z_reports_immutable
    BEFORE UPDATE OR DELETE ON cash_session_z_reports
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER cash_session_z_reports_no_truncate
    BEFORE TRUNCATE ON cash_session_z_reports
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();
