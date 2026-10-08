-- Invoice/quotation round 2 R2-BC (reserved 0081). Staff payment-terms / due
-- date override on NEW direct invoices and per-line discounts on NEW direct
-- invoice lines. No existing row, sealed render document or digest is changed:
-- the builder appends line discount members only when a line's pricing snapshot
-- recorded one, and reads an override row only when one was captured, so every
-- other document renders byte-for-byte as before.

-- Receivable due provenance: a direct invoice whose staff overrode the
-- customer's effective terms records that override, not the party policy.
ALTER TABLE subledger_entries
    DROP CONSTRAINT subledger_entries_payment_terms_snapshot_source_check;
ALTER TABLE subledger_entries
    ADD CONSTRAINT subledger_entries_payment_terms_snapshot_source_check
    CHECK (payment_terms_snapshot_source IN (
        'captured_at_posting','legacy_unknown','accepted_quote_revision','invoice_override'
    ));

-- Immutable override captured once inside the direct sale posting transaction,
-- for any customer invoice (also fully paid ones, so the frozen invoice shows
-- the agreed due date). `due_on` is always the effective date and
-- `payment_terms_days` the days from the invoice business date to it;
-- `override_kind` says which one staff entered.
CREATE TABLE document_payment_terms_overrides (
    document_id TEXT PRIMARY KEY REFERENCES documents(id),
    override_kind TEXT NOT NULL CONSTRAINT document_payment_terms_overrides_kind_valid
        CHECK (override_kind IN ('payment_terms_days', 'due_on')),
    payment_terms_days INTEGER NOT NULL CONSTRAINT document_payment_terms_overrides_days_valid
        CHECK (payment_terms_days BETWEEN 0 AND 3650),
    due_on DATE NOT NULL,
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- Only an issued-but-unsealed customer sale may receive an override: the issue
-- snapshot exists and the deferred render seal has not run, i.e. inside the
-- sale's own posting transaction. Accepted-quote fulfillment (which carries the
-- accepted offer's terms), walk-in sales, legacy and sealed documents cannot.
CREATE FUNCTION guard_document_payment_terms_override() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        JOIN parties p ON p.id = d.party_id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
          AND i.accepted_offer IS NULL AND p.is_customer
          AND NEW.due_on = COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE 'Asia/Qatar')::date)
                           + NEW.payment_terms_days
    ) THEN
        RAISE EXCEPTION 'payment terms override is only captured for an issued direct customer sale'
            USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document payment terms are sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER document_payment_terms_overrides_insert_guard
    BEFORE INSERT ON document_payment_terms_overrides
    FOR EACH ROW EXECUTE FUNCTION guard_document_payment_terms_override();
CREATE TRIGGER document_payment_terms_overrides_immutable
    BEFORE UPDATE OR DELETE ON document_payment_terms_overrides
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_payment_terms_overrides_no_truncate
    BEFORE TRUNCATE ON document_payment_terms_overrides
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- Editors list a serialized model's available units directly.
CREATE INDEX devices_variant_status_id_idx ON devices (variant_id, status, id);

-- Verbatim copy of the 0079 builder with two additive changes:
-- 1. a line whose pricing snapshot recorded a line discount gains
--    `line_discount_amount` (and `line_discount_percent` when entered as a
--    percent); other lines are unchanged;
-- 2. `terms` reads a captured invoice override (provenance `invoice_override`)
--    before the subledger fallback; documents without one are unchanged.
CREATE OR REPLACE FUNCTION build_document_render_snapshot(target_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
WITH facts AS (
    SELECT d.*, i.snapshot_version, i.issuer, i.customer,
           i.tax_status AS issue_tax_status, i.tax_applied AS issue_tax_applied, i.accepted_offer,
           i.issuer_presentation AS issue_issuer_presentation,
           COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind<>'account'),0)::numeric(20,2) AS gross,
           COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind='account'),0)::numeric(20,2) AS discount,
           COALESCE((SELECT SUM(rs.amount) FROM recorded_settlements rs
                     WHERE rs.document_id=d.id),0)::numeric(20,2) AS tender,
           CASE WHEN (d.doc_type IN ('sale','supplier_purchase','customer_purchase','sale_return','purchase_return','sale_credit_note')
                 OR (d.doc_type='reversal' AND EXISTS (
                     SELECT 1 FROM documents origin WHERE origin.id=d.originating_document_id
                     AND origin.doc_type IN ('sale','supplier_purchase','customer_purchase','sale_return','purchase_return','sale_credit_note'))))
                 AND EXISTS (SELECT 1 FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id
                             WHERE j.document_id=d.id AND jl.memo='on_account')
                THEN COALESCE((SELECT SUM(se.amount) FROM subledger_entries se
                               WHERE se.document_id=d.id AND se.entry_kind IN ('receivable','payable')),0)
                ELSE 0 END::numeric(20,2) AS original_on_account
    FROM documents d LEFT JOIN document_issue_snapshots i ON i.document_id=d.id
    WHERE d.id=target_id
), totals AS (
    SELECT facts.*, CASE
        WHEN doc_type='sale_return' THEN tender + abs(original_on_account)
        WHEN doc_type IN ('customer_receipt','customer_deposit','customer_deposit_refund',
                          'supplier_payment','supplier_advance','supplier_advance_refund') THEN tender
        ELSE gross-discount END::numeric(20,2) AS total FROM facts
)
SELECT jsonb_build_object(
    'contract_version',1,
    'document_id',t.id,'document_type',t.doc_type,'document_number',t.doc_number,
    'snapshot_version',COALESCE(t.snapshot_version,0),
    'identity_provenance',CASE WHEN t.snapshot_version IS NULL THEN 'legacy_unknown' ELSE 'recorded_at_issue' END,
    'issuer',COALESCE(t.issuer,jsonb_build_object('name',NULL,'address',NULL,'phone',NULL,'email',NULL)),
    'party_id',t.party_id,'customer',t.customer,'currency',t.currency,
    'issued_at',t.posted_at,'tax_status',COALESCE(t.issue_tax_status,'legacy_unknown'),
    'tax_applied',COALESCE(t.issue_tax_applied,false),
    'lines',COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'line_no',dl.line_no,'line_kind',dl.line_kind,'quantity',dl.quantity::text,
        'unit_price',dl.unit_price::text,'gross_amount',dl.line_amount::text,
        'net_amount',dl.pricing_snapshot->>'net_entitlement',
        'identity',jsonb_build_object(
            'recorded_at_posting',dl.identity_snapshot IS NOT NULL,
            'brand',dl.identity_snapshot->>'brand','product_name',dl.identity_snapshot->>'product_name',
            'variant_name',dl.identity_snapshot->>'variant_name','sku',dl.identity_snapshot->>'sku',
            'service_name',dl.identity_snapshot->>'service_name',
            'base_unit_name',dl.identity_snapshot->>'base_unit_name','base_unit_symbol',dl.identity_snapshot->>'base_unit_symbol',
            'pack_name',dl.identity_snapshot->>'pack_name','pack_symbol',dl.identity_snapshot->>'pack_symbol',
            'transaction_quantity',dl.identity_snapshot->>'transaction_quantity',
            'transaction_unit_price',dl.identity_snapshot->>'transaction_unit_price',
            'imeis',COALESCE(dl.identity_snapshot->'imeis','[]'::jsonb),'serial',dl.identity_snapshot->>'serial'
        )) || CASE WHEN dl.pricing_snapshot ? 'line_discount_amount'
                   THEN jsonb_strip_nulls(jsonb_build_object(
                       'line_discount_amount',dl.pricing_snapshot->>'line_discount_amount',
                       'line_discount_percent',dl.pricing_snapshot->>'line_discount_percent'))
                   ELSE '{}'::jsonb END ORDER BY dl.line_no)
        FROM document_lines dl WHERE dl.document_id=t.id AND dl.line_kind<>'account'),'[]'::jsonb),
    'amounts',jsonb_build_object('subtotal',t.gross::text,
        'discount',CASE WHEN t.doc_type='sale_return' THEN (t.gross-t.total)::numeric(20,2)::text ELSE t.discount::text END,
        'tax','0.00','total',t.total::text),
    'original_on_account',t.original_on_account::text,
    'terms',CASE WHEN t.accepted_offer IS NOT NULL THEN jsonb_build_object(
        'payment_terms_days',(t.accepted_offer->>'payment_terms_days')::integer,
        'due_on',(SELECT se.due_on::text FROM subledger_entries se WHERE se.document_id=t.id
                   AND se.entry_kind='receivable' ORDER BY se.id LIMIT 1),
        'provenance','accepted_quote_revision')
        WHEN EXISTS (SELECT 1 FROM document_payment_terms_overrides o WHERE o.document_id=t.id)
        THEN (SELECT jsonb_build_object('payment_terms_days',o.payment_terms_days,
                'due_on',o.due_on::text,'provenance','invoice_override')
              FROM document_payment_terms_overrides o WHERE o.document_id=t.id)
        ELSE COALESCE((SELECT jsonb_build_object('payment_terms_days',se.payment_terms_days_snapshot,
        'due_on',se.due_on::text,'provenance',COALESCE(se.payment_terms_snapshot_source,'legacy_unknown'))
        FROM subledger_entries se WHERE se.document_id=t.id AND se.entry_kind IN ('receivable','payable')
        ORDER BY se.id LIMIT 1),jsonb_build_object('payment_terms_days',NULL,'due_on',NULL,'provenance','not_applicable')) END,
    'references',jsonb_build_object('originating_document_id',t.originating_document_id,'linked_document_id',t.linked_document_id)
) || CASE WHEN t.accepted_offer IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('accepted_offer',t.accepted_offer) END
  || CASE WHEN t.snapshot_version IS NOT NULL
               AND to_jsonb(t)->>'transaction_date' IS NOT NULL
               AND to_jsonb(t)->>'transaction_date_source' IS NOT NULL
          THEN jsonb_build_object('transaction_date',to_jsonb(t)->>'transaction_date',
                                  'transaction_date_source',to_jsonb(t)->>'transaction_date_source')
          ELSE '{}'::jsonb END
  || COALESCE((SELECT jsonb_build_object('presentation',jsonb_build_object(
                  'customer_reference',pr.customer_reference,'customer_notes',pr.customer_notes))
               FROM document_issue_presentations pr WHERE pr.document_id=t.id),'{}'::jsonb)
  || CASE WHEN t.issue_issuer_presentation IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('issuer_presentation',t.issue_issuer_presentation) END
  FROM totals t;
$$;
