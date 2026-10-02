-- New issue snapshots only. No legacy identity backfill or number rewrite.
CREATE TABLE document_number_series (
    doc_type TEXT PRIMARY KEY,
    prefix TEXT NOT NULL CHECK (prefix ~ '^[A-Z][A-Z0-9_]{0,15}$'),
    last_value BIGINT NOT NULL CHECK (last_value >= 0)
);

CREATE TABLE document_issue_snapshots (
    document_id TEXT PRIMARY KEY REFERENCES documents(id),
    snapshot_version INTEGER NOT NULL DEFAULT 1 CHECK (snapshot_version = 1),
    issuer JSONB NOT NULL,
    customer JSONB,
    tax_status TEXT NOT NULL,
    tax_applied BOOLEAN NOT NULL CHECK (NOT tax_applied),
    captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE document_render_snapshots (
    document_id TEXT PRIMARY KEY REFERENCES document_issue_snapshots(document_id),
    snapshot_version INTEGER NOT NULL CHECK (snapshot_version = 1),
    render_document JSONB NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only internal outbox. Consumer attempts/leases/receipts are separate.
-- Enqueue is not authorization for customer email.
CREATE TABLE document_event_outbox (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES document_render_snapshots(document_id),
    snapshot_version INTEGER NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type = 'document.issued'),
    payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (document_id, snapshot_version, event_type)
);

CREATE OR REPLACE FUNCTION build_document_render_snapshot(target_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
WITH facts AS (
    SELECT d.*, i.snapshot_version, i.issuer, i.customer,
           i.tax_status AS issue_tax_status, i.tax_applied AS issue_tax_applied,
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
        )) ORDER BY dl.line_no)
        FROM document_lines dl WHERE dl.document_id=t.id AND dl.line_kind<>'account'),'[]'::jsonb),
    'amounts',jsonb_build_object('subtotal',t.gross::text,
        'discount',CASE WHEN t.doc_type='sale_return' THEN (t.gross-t.total)::numeric(20,2)::text ELSE t.discount::text END,
        'tax','0.00','total',t.total::text),
    'original_on_account',t.original_on_account::text,
    'terms',COALESCE((SELECT jsonb_build_object('payment_terms_days',se.payment_terms_days_snapshot,
        'due_on',se.due_on::text,'provenance',COALESCE(se.payment_terms_snapshot_source,'legacy_unknown'))
        FROM subledger_entries se WHERE se.document_id=t.id AND se.entry_kind IN ('receivable','payable')
        ORDER BY se.id LIMIT 1),jsonb_build_object('payment_terms_days',NULL,'due_on',NULL,'provenance','not_applicable')),
    'references',jsonb_build_object('originating_document_id',t.originating_document_id,'linked_document_id',t.linked_document_id)
) FROM totals t;
$$;

CREATE OR REPLACE FUNCTION seal_document_render_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO document_render_snapshots(document_id,snapshot_version,render_document)
    VALUES(NEW.document_id,NEW.snapshot_version,build_document_render_snapshot(NEW.document_id));
    INSERT INTO document_event_outbox(id,document_id,snapshot_version,event_type,payload)
    VALUES(NEW.document_id || ':issued:' || NEW.snapshot_version::text,
           NEW.document_id,NEW.snapshot_version,'document.issued',
           jsonb_build_object('document_id',NEW.document_id,'snapshot_version',NEW.snapshot_version,'contract_version',1));
    RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER document_issue_snapshot_seal
    AFTER INSERT ON document_issue_snapshots DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION seal_document_render_snapshot();

CREATE TRIGGER document_issue_snapshots_immutable BEFORE UPDATE OR DELETE ON document_issue_snapshots
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_render_snapshots_immutable BEFORE UPDATE OR DELETE ON document_render_snapshots
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_event_outbox_immutable BEFORE UPDATE OR DELETE ON document_event_outbox
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_issue_snapshots_no_truncate BEFORE TRUNCATE ON document_issue_snapshots
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_render_snapshots_no_truncate BEFORE TRUNCATE ON document_render_snapshots
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_event_outbox_no_truncate BEFORE TRUNCATE ON document_event_outbox
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();
