-- Lane BE-A (12 Dec 2026): document figures, quote views and expiry, and
-- the per-document look (owner decision: frozen at post/issue in its own
-- table, optional in the render document so every existing digest stays
-- byte-identical; documents with a look render with template version 2).

-- One view counter per customer quote link. Counters only advance; rows are
-- never deleted.
CREATE TABLE quote_grant_views (
    grant_id TEXT PRIMARY KEY REFERENCES quote_resource_grants(id),
    view_count INTEGER NOT NULL CHECK (view_count > 0),
    first_viewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_viewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK (last_viewed_at >= first_viewed_at)
);

CREATE FUNCTION guard_quote_grant_view() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'quote link views are never deleted' USING ERRCODE = '23514';
    END IF;
    IF NEW.grant_id IS DISTINCT FROM OLD.grant_id
       OR NEW.first_viewed_at IS DISTINCT FROM OLD.first_viewed_at
       OR NEW.view_count < OLD.view_count
       OR NEW.last_viewed_at < OLD.last_viewed_at THEN
        RAISE EXCEPTION 'quote link view counters only advance' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER quote_grant_views_guard BEFORE UPDATE OR DELETE ON quote_grant_views
FOR EACH ROW EXECUTE FUNCTION guard_quote_grant_view();
CREATE TRIGGER quote_grant_views_no_truncate BEFORE TRUNCATE ON quote_grant_views
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();

-- A sent version staff marked expired before its validity ran out. The
-- version's own expires_at never changes; expiry is this fact or that time.
CREATE TABLE quote_revision_expiries (
    revision_id TEXT PRIMARY KEY REFERENCES quote_revisions(id),
    work_item_id TEXT NOT NULL REFERENCES sales_work_items(id),
    marked_by_user_id TEXT NOT NULL REFERENCES users(id),
    marked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX quote_revision_expiries_work_item_idx ON quote_revision_expiries (work_item_id);
CREATE TRIGGER quote_revision_expiries_immutable BEFORE UPDATE OR DELETE ON quote_revision_expiries
FOR EACH ROW EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_revision_expiries_no_truncate BEFORE TRUNCATE ON quote_revision_expiries
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();

-- The look a document is drawn with. Shape only; the server checks values.
CREATE FUNCTION document_appearance_shape_ok(value JSONB) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
    SELECT value IS NULL OR (
        jsonb_typeof(value) = 'object'
        AND value->>'layout' IN ('classic', 'split', 'ledger')
        AND value->>'accent' ~ '^#[0-9a-f]{6}$'
        AND value->>'spacing' IN ('roomy', 'tight')
        AND jsonb_typeof(value->'show_logo') = 'boolean'
        AND jsonb_typeof(value->'show_line_details') = 'boolean'
        AND jsonb_typeof(value->'show_discount') = 'boolean'
        AND jsonb_typeof(value->'show_terms') = 'boolean'
        AND (SELECT count(*) FROM jsonb_object_keys(value)) = 7
    )
$$;

ALTER TABLE sales_work_items
    ADD COLUMN title TEXT CONSTRAINT sales_work_items_title_valid
        CHECK (title IS NULL OR (char_length(title) BETWEEN 1 AND 200 AND btrim(title) <> '')),
    ADD COLUMN appearance JSONB CONSTRAINT sales_work_items_appearance_valid
        CHECK (document_appearance_shape_ok(appearance));

ALTER TABLE shop_settings
    ADD COLUMN document_appearance_default JSONB CONSTRAINT shop_settings_document_appearance_valid
        CHECK (document_appearance_shape_ok(document_appearance_default));

-- Title and look captured for a NEW sale inside its posting transaction,
-- before the deferred render seal, exactly like 0077 presentations.
CREATE TABLE document_issue_appearances (
    document_id TEXT PRIMARY KEY REFERENCES documents(id),
    title TEXT CONSTRAINT document_issue_appearances_title_valid
        CHECK (title IS NULL OR (char_length(title) BETWEEN 1 AND 200 AND btrim(title) <> '')),
    appearance JSONB CONSTRAINT document_issue_appearances_appearance_valid
        CHECK (document_appearance_shape_ok(appearance)),
    captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT document_issue_appearances_not_empty CHECK (title IS NOT NULL OR appearance IS NOT NULL)
);

CREATE FUNCTION guard_document_issue_appearance() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
    ) THEN
        RAISE EXCEPTION 'a look is only captured for an issued sale' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document look is sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER document_issue_appearances_insert_guard
    BEFORE INSERT ON document_issue_appearances
    FOR EACH ROW EXECUTE FUNCTION guard_document_issue_appearance();
CREATE TRIGGER document_issue_appearances_immutable
    BEFORE UPDATE OR DELETE ON document_issue_appearances
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_issue_appearances_no_truncate
    BEFORE TRUNCATE ON document_issue_appearances
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- Template version 2 draws documents that carry a look.
ALTER TABLE document_artifacts DROP CONSTRAINT document_artifacts_template_version_check,
    ADD CONSTRAINT document_artifacts_template_version_check CHECK (template_version IN (1, 2));
ALTER TABLE document_deliveries DROP CONSTRAINT document_deliveries_template_version_check,
    ADD CONSTRAINT document_deliveries_template_version_check CHECK (template_version IN (1, 2));

-- Copy of the 0122 builder plus one trailing optional `title`/`appearance`
-- block. Without a document_issue_appearances row the output is identical.
CREATE OR REPLACE FUNCTION build_document_render_snapshot(target_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
WITH scale AS (
    SELECT business_money_scale() AS places
), facts AS (
    SELECT d.*, i.snapshot_version, i.issuer, i.customer,
           i.tax_status AS issue_tax_status, i.tax_applied AS issue_tax_applied, i.accepted_offer,
           i.issuer_presentation AS issue_issuer_presentation, scale.places,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind NOT IN ('account','charge')),0),scale.places) AS gross,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind='account'),0),scale.places) AS discount,
           EXISTS (SELECT 1 FROM document_lines dl WHERE dl.document_id=d.id
                   AND dl.line_kind='charge' AND dl.memo='service_charge') AS has_service_charge,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind='charge' AND dl.memo='service_charge'),0),scale.places) AS service_charge,
           (SELECT dl.identity_snapshot->>'percent' FROM document_lines dl
             WHERE dl.document_id=d.id AND dl.line_kind='charge' AND dl.memo='service_charge'
             ORDER BY dl.line_no LIMIT 1) AS service_charge_percent,
           EXISTS (SELECT 1 FROM document_lines dl WHERE dl.document_id=d.id
                   AND dl.line_kind='charge' AND dl.memo='tip') AS has_tip,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind='charge' AND dl.memo='tip'),0),scale.places) AS tip,
           round(COALESCE((SELECT SUM(rs.amount) FROM recorded_settlements rs
                     WHERE rs.document_id=d.id),0),scale.places) AS tender,
           round(CASE WHEN (d.doc_type IN ('sale','supplier_purchase','customer_purchase','sale_return','purchase_return','sale_credit_note')
                 OR (d.doc_type='reversal' AND EXISTS (
                     SELECT 1 FROM documents origin WHERE origin.id=d.originating_document_id
                     AND origin.doc_type IN ('sale','supplier_purchase','customer_purchase','sale_return','purchase_return','sale_credit_note'))))
                 AND EXISTS (SELECT 1 FROM journals j JOIN journal_lines jl ON jl.journal_id=j.id
                             WHERE j.document_id=d.id AND jl.memo='on_account')
                THEN COALESCE((SELECT SUM(se.amount) FROM subledger_entries se
                               WHERE se.document_id=d.id AND se.entry_kind IN ('receivable','payable')),0)
                ELSE 0 END,scale.places) AS original_on_account
    FROM documents d CROSS JOIN scale LEFT JOIN document_issue_snapshots i ON i.document_id=d.id
    WHERE d.id=target_id
), totals AS (
    SELECT facts.*, round(CASE
        WHEN doc_type='sale_return' THEN tender + abs(original_on_account)
        WHEN doc_type IN ('customer_receipt','customer_deposit','customer_deposit_refund',
                          'supplier_payment','supplier_advance','supplier_advance_refund') THEN tender
        ELSE gross-discount+service_charge+tip END,places) AS total FROM facts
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
                   ELSE '{}'::jsonb END
           || CASE WHEN jsonb_typeof(dl.identity_snapshot->'options') = 'array'
                   THEN jsonb_build_object('options',dl.identity_snapshot->'options')
                   ELSE '{}'::jsonb END ORDER BY dl.line_no)
        FROM document_lines dl WHERE dl.document_id=t.id AND dl.line_kind NOT IN ('account','charge')),'[]'::jsonb),
    'amounts',jsonb_build_object('subtotal',t.gross::text,
        'discount',CASE WHEN t.doc_type='sale_return' THEN round(t.gross-t.total,t.places)::text ELSE t.discount::text END,
        'tax',round(0::numeric,t.places)::text,'total',t.total::text)
        || CASE WHEN t.has_service_charge THEN jsonb_strip_nulls(jsonb_build_object(
               'service_charge',t.service_charge::text,
               'service_charge_percent',t.service_charge_percent)) ELSE '{}'::jsonb END
        || CASE WHEN t.has_tip THEN jsonb_build_object('tip',t.tip::text) ELSE '{}'::jsonb END,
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
  || COALESCE((SELECT jsonb_build_object('service',jsonb_build_object(
                  'order_number',sf.order_number,'order_type',sf.order_type,
                  'table_label',sf.table_label,'guests',sf.guests))
               FROM document_issue_service_facts sf WHERE sf.document_id=t.id),'{}'::jsonb)
  || COALESCE((SELECT jsonb_strip_nulls(jsonb_build_object('title',ap.title,'appearance',ap.appearance))
               FROM document_issue_appearances ap WHERE ap.document_id=t.id),'{}'::jsonb)
  FROM totals t;
$$;
