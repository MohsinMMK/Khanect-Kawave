-- Calendar activity indexes (reserved 0097). Indexes only: no table, column,
-- constraint, trigger or data changes, so every invariant and sealed document
-- is as before.
--
-- The calendar counts what happened per day from records that already exist.
-- The new-record sources filter parties, products and services by when they
-- were made, and nothing led with created_at, so each read scanned the whole
-- table. The audit sources read one action over a date range; the partial index
-- holds only the actions a source names (live_tests_calendar compares the two),
-- so the far more common audit rows add nothing to it.

CREATE INDEX IF NOT EXISTS parties_created_at_idx
    ON parties (created_at);

CREATE INDEX IF NOT EXISTS products_created_at_idx
    ON products (created_at);

CREATE INDEX IF NOT EXISTS services_created_at_idx
    ON services (created_at);

CREATE INDEX IF NOT EXISTS audit_events_calendar_activity_idx
    ON audit_events (action, occurred_at)
    WHERE action IN (
        'device.release_hold',
        'inventory_transfer.cancel',
        'inventory_transfer.create',
        'inventory_transfer.dispatch',
        'inventory_transfer.receive',
        'inventory_transfer.return',
        'period.close',
        'period.reopen',
        'product.update',
        'quote.approve',
        'quote.decline',
        'quote.revision.issue',
        'sales_work.accept',
        'sales_work.cancel',
        'sales_work.issue',
        'service.update',
        'variant.update'
    );
