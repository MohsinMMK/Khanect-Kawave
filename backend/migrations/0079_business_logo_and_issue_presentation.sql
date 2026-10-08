-- Invoice/quotation round 2 R2-BA (reserved 0079). Immutable versioned business
-- logo assets, the current-logo pointer, and frozen issuer presentation
-- (payment details, footer, return policy, logo reference, receipt flag) on NEW
-- sale issue snapshots. No existing row, sealed render document or digest is
-- changed: the builder appends `issuer_presentation` only when a new issue
-- captured one, so documents without it render byte-for-byte as before.

-- Raster only (PNG/JPEG/WebP; never SVG), at most 256 KiB, sniffed by the API.
-- One row per distinct byte content; rows are never updated or deleted, so a
-- frozen asset id + sha256 in an issued document always resolves to the bytes.
CREATE TABLE business_logo_assets (
    id TEXT PRIMARY KEY,
    mime TEXT NOT NULL CONSTRAINT business_logo_assets_mime_valid
        CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
    bytes BYTEA NOT NULL CONSTRAINT business_logo_assets_size_valid
        CHECK (octet_length(bytes) BETWEEN 1 AND 262144),
    sha256 TEXT NOT NULL UNIQUE CONSTRAINT business_logo_assets_sha256_valid
        CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    width INTEGER CHECK (width IS NULL OR width BETWEEN 1 AND 65535),
    height INTEGER CHECK (height IS NULL OR height BETWEEN 1 AND 65535),
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER business_logo_assets_immutable
    BEFORE UPDATE OR DELETE ON business_logo_assets
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER business_logo_assets_no_truncate
    BEFORE TRUNCATE ON business_logo_assets
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- Removing the logo clears only this pointer; the asset stays immutable.
ALTER TABLE shop_settings
    ADD COLUMN current_logo_asset_id TEXT REFERENCES business_logo_assets(id);

-- Captured by the API inside the sale posting transaction (header insert),
-- never later. NULL for every existing snapshot and for issues with nothing set.
ALTER TABLE document_issue_snapshots
    ADD COLUMN issuer_presentation JSONB
        CONSTRAINT document_issue_snapshots_issuer_presentation_object
        CHECK (issuer_presentation IS NULL OR (jsonb_typeof(issuer_presentation) = 'object'
               AND issuer_presentation <> '{}'::jsonb));

-- Verbatim copy of the 0077 builder plus one trailing optional
-- `issuer_presentation` object read from the frozen issue snapshot only.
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
        )) ORDER BY dl.line_no)
        FROM document_lines dl WHERE dl.document_id=t.id AND dl.line_kind<>'account'),'[]'::jsonb),
    'amounts',jsonb_build_object('subtotal',t.gross::text,
        'discount',CASE WHEN t.doc_type='sale_return' THEN (t.gross-t.total)::numeric(20,2)::text ELSE t.discount::text END,
        'tax','0.00','total',t.total::text),
    'original_on_account',t.original_on_account::text,
    'terms',CASE WHEN t.accepted_offer IS NOT NULL THEN jsonb_build_object(
        'payment_terms_days',(t.accepted_offer->>'payment_terms_days')::integer,
        'due_on',(SELECT se.due_on::text FROM subledger_entries se WHERE se.document_id=t.id
                   AND se.entry_kind='receivable' ORDER BY se.id LIMIT 1),
        'provenance','accepted_quote_revision') ELSE COALESCE((SELECT jsonb_build_object('payment_terms_days',se.payment_terms_days_snapshot,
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
