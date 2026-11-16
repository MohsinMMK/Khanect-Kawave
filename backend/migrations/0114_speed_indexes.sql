-- Speed-up indexes (owner approval, 16 Nov 2026). Indexes only: no table,
-- row, document, posting, price or stock rule changes, and every query
-- answers exactly as before, only faster.
--
-- Migrations run inside a transaction, so these are plain CREATE INDEX
-- (not CONCURRENTLY). Each table is small enough in every live shop for the
-- short write lock this takes during the manual release.

-- 1. Stock on hand. `accessory_on_hand` sums quantity and value for one item
--    at one location while the location lock is held. With the sums carried
--    in the index, the append-only history is read without visiting the table.
CREATE INDEX stock_cost_events_onhand_idx
    ON stock_cost_events (location_id, variant_id)
    INCLUDE (quantity, value_amount)
    WHERE device_id IS NULL;

-- 2. Account balances. The card clearing balance and similar per-account
--    sums read debit and credit straight from the index. It covers every
--    lookup the plain account index served, so that one goes.
CREATE INDEX journal_lines_account_amounts_idx
    ON journal_lines (account_id)
    INCLUDE (journal_id, debit_amount, credit_amount);
DROP INDEX journal_lines_account_id_idx;

-- 3. Email delivery jobs. The delivery worker checks every few seconds for
--    jobs whose lease ran out; `dispatching` was not in the due index, so
--    that check read every delivery the shop ever sent.
CREATE INDEX document_deliveries_lease_idx
    ON document_deliveries (business_id, lease_until)
    WHERE status IN ('dispatching', 'rendering', 'ready');

-- 4. Warranty expiry. The sweep every minute looks only at active
--    warranties with an end date.
CREATE INDEX device_warranties_active_end_idx
    ON device_warranties (ends_on)
    WHERE status = 'active' AND ends_on IS NOT NULL;

-- 5. A customer's documents. The customer register's "last seen" date reads
--    a customer's posted documents by kind; the dates ride in the index.
CREATE INDEX documents_party_posted_idx
    ON documents (party_id, doc_type)
    INCLUDE (transaction_date, posted_at)
    WHERE status = 'posted' AND posted_at IS NOT NULL;

-- 6. Duplicates: each is fully covered by an index that stays, so dropping
--    it only makes writes cheaper.
--    devices (variant_id)            -> devices_variant_status_id_idx (variant_id, status, id)
--    product_trims (product_id)      -> product_trims_product_name_uniq (product_id, lower(name))
--    subledger_entries (party_id, entry_kind) WHERE receivable AND open
--                                    -> subledger_entries_receivable_due_idx (party_id, due_on), same condition,
--                                       and subledger_entries_party_idx (party_id, entry_kind)
DROP INDEX devices_variant_id_idx;
DROP INDEX product_trims_product_id_idx;
DROP INDEX subledger_entries_credit_exposure_idx;
