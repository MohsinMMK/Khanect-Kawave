-- TRUNCATE bypasses row-level insert/update/delete seals. Guard the statement
-- independently of fulfillment foreign keys or the application's SQL grants.
CREATE TRIGGER document_lines_no_truncate
    BEFORE TRUNCATE ON document_lines
    FOR EACH STATEMENT
    EXECUTE FUNCTION forbid_ledger_mutation();
