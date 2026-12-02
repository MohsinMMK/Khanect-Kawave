-- Tips and service charge (owner decision D4 of 2 December 2026). A sale may
-- carry two charges on top of its items: the shop's service charge, a set
-- percentage of the items after discount, and a tip the customer adds. Each
-- is a `charge` document line, so the payments still add up to the sale
-- total for every reader. The service charge is the shop's own income; a tip
-- is owed to staff until it is paid out. The rate is frozen on the line.
-- No earlier document, snapshot or digest changes: the builder below adds
-- the charge amounts only when a sale has them.

ALTER TABLE document_lines
    DROP CONSTRAINT document_lines_line_kind_check,
    ADD CONSTRAINT document_lines_line_kind_check CHECK (
        line_kind IN ('device', 'accessory', 'service', 'account', 'settlement', 'charge')
    ),
    ADD CONSTRAINT document_lines_charge_valid CHECK (
        line_kind <> 'charge'
        OR (memo IN ('service_charge', 'tip')
            AND variant_id IS NULL AND device_id IS NULL AND service_id IS NULL)
    );

-- The shop's service charge: null is off. When dine-in only, takeaway and
-- delivery orders never carry it.
ALTER TABLE shop_settings
    ADD COLUMN service_charge_percent NUMERIC(5, 2)
        CONSTRAINT shop_settings_service_charge_percent_valid
        CHECK (service_charge_percent IS NULL
               OR (service_charge_percent > 0 AND service_charge_percent <= 50)),
    ADD COLUMN service_charge_dine_in_only BOOLEAN NOT NULL DEFAULT TRUE;

-- Two posting accounts, provisioned like inventory loss and gain (0036): an
-- existing account keeps its code and the new one takes a free suffix.
CREATE OR REPLACE FUNCTION provision_table_service_accounts()
RETURNS VOID AS $$
DECLARE
    spec RECORD;
    candidate TEXT;
    suffix INTEGER;
BEGIN
    LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
    FOR spec IN SELECT * FROM (VALUES
        ('2150', 'Tips owed to staff', 'liability', 'current_liabilities', 'tips_payable', TRUE),
        ('4150', 'Service charge income', 'revenue', 'income', 'revenue_service_charge', FALSE)
    ) AS specs(code, name, nature, report_group, purpose, manual)
    LOOP
        IF EXISTS (SELECT 1 FROM accounts WHERE account_purpose = spec.purpose) THEN
            CONTINUE;
        END IF;
        candidate := spec.code;
        suffix := 0;
        WHILE EXISTS (SELECT 1 FROM accounts WHERE code = candidate OR id = 'acct-' || candidate) LOOP
            suffix := suffix + 1;
            candidate := spec.code || '-' || suffix;
        END LOOP;
        INSERT INTO accounts (id, code, name, nature, report_group, account_purpose,
                              is_control, manual_posting_allowed, is_system, is_active)
        VALUES ('acct-' || candidate, candidate, spec.name, spec.nature, spec.report_group,
                spec.purpose, FALSE, spec.manual, TRUE, TRUE);
    END LOOP;
END;
$$ LANGUAGE plpgsql;
SELECT provision_table_service_accounts();

-- Copy of the 0120 builder. Charge lines stay out of `lines` and the
-- subtotal; the total adds them; `amounts` names each charge only when the
-- document has one, so every earlier output is unchanged.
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
  FROM totals t;
$$;
