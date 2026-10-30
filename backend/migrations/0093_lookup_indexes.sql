-- Lookup indexes (reserved 0093). Indexes only: no table, column, constraint,
-- trigger or data changes, so every invariant and sealed document is as before.
--
-- Each new index covers a foreign key the API filters or joins on that had no
-- index starting with it, so the lookup scanned the whole child table:
--   till close and daily money read a session's movements; reversal finds the
--     sessions a document moved cash in;
--   document balances list each entry's allocations from either side;
--   a warranty claim lists its history;
--   delivery notes find the fulfillment lines of a sale line;
--   saved-sale and quote pages narrow to one customer.
-- The stock movements register pages newest first by (occurred_at, id); no
-- index led with occurred_at, so every page sorted all matching events.

CREATE INDEX IF NOT EXISTS cash_session_movements_session_idx
    ON cash_session_movements (session_id);

CREATE INDEX IF NOT EXISTS cash_session_movements_document_idx
    ON cash_session_movements (document_id);

CREATE INDEX IF NOT EXISTS allocations_source_entry_idx
    ON allocations (source_entry_id);

CREATE INDEX IF NOT EXISTS allocations_target_entry_idx
    ON allocations (target_entry_id);

CREATE INDEX IF NOT EXISTS warranty_claim_events_claim_idx
    ON warranty_claim_events (claim_id, created_at);

CREATE INDEX IF NOT EXISTS fulfillment_record_lines_document_line_idx
    ON fulfillment_record_lines (document_line_id);

CREATE INDEX IF NOT EXISTS sales_work_items_party_idx
    ON sales_work_items (party_id);

CREATE INDEX IF NOT EXISTS stock_cost_events_occurred_idx
    ON stock_cost_events (occurred_at DESC, id DESC);

-- Scan-to-fill looks an item up by the first 8 IMEI digits with LIKE 'tac%'.
-- Under the database's en_US collation the existing IMEI index cannot serve a
-- prefix match; a text_pattern_ops index can.
CREATE INDEX IF NOT EXISTS device_identifiers_imei_prefix_idx
    ON device_identifiers (value text_pattern_ops)
    WHERE identifier_type = 'imei';

-- Three plain indexes repeat the columns of a unique constraint on the same
-- table (a btree scans either direction), so they only cost writes.
DROP INDEX IF EXISTS sales_work_lines_item_idx;
DROP INDEX IF EXISTS purchase_order_lines_order_idx;
DROP INDEX IF EXISTS quote_revisions_work_idx;
