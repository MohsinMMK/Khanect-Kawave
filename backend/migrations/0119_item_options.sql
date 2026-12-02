-- Item options (owner decision D3 of 2 December 2026): a café's choices
-- such as Milk (Oat milk +3.00) or Extras (Extra shot +4.00). The shop keeps
-- option groups, each with its choices and their prices, and links groups to
-- the products they apply to. A group asks for at least `min_choices` and at
-- most `max_choices` choices; a group with a minimum above zero is required.
--
-- Catalog description only. A sale copies each chosen option's group name,
-- choice name and price onto its line (`identity_snapshot.options`) with a
-- key for the set (`identity_snapshot.options_key`), and the line price
-- includes them, so later menu changes never alter a posted sale. Groups and
-- choices are never deleted, only turned off, so held carts and posted lines
-- keep naming real rows.

CREATE TABLE option_groups (
    id TEXT PRIMARY KEY CONSTRAINT option_groups_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    name TEXT NOT NULL CONSTRAINT option_groups_name_valid
        CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
    min_choices INTEGER NOT NULL DEFAULT 0
        CONSTRAINT option_groups_min_valid CHECK (min_choices BETWEEN 0 AND 20),
    max_choices INTEGER NOT NULL DEFAULT 1
        CONSTRAINT option_groups_max_valid CHECK (max_choices BETWEEN 1 AND 20),
    sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT option_groups_sort_order_valid CHECK (sort_order >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT option_groups_min_within_max CHECK (min_choices <= max_choices)
);

CREATE UNIQUE INDEX option_groups_active_name_unique
    ON option_groups (lower(name)) WHERE is_active;

CREATE TABLE option_choices (
    id TEXT PRIMARY KEY CONSTRAINT option_choices_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    group_id TEXT NOT NULL REFERENCES option_groups (id),
    name TEXT NOT NULL CONSTRAINT option_choices_name_valid
        CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
    -- What the choice adds to one unit of the line; zero for a free choice.
    price NUMERIC(20, 2) NOT NULL DEFAULT 0 CONSTRAINT option_choices_price_valid CHECK (price >= 0),
    sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT option_choices_sort_order_valid CHECK (sort_order >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX option_choices_active_name_unique
    ON option_choices (group_id, lower(name)) WHERE is_active;
CREATE INDEX option_choices_group_idx ON option_choices (group_id, sort_order);

-- Which groups a product asks for, in the order Sell shows them.
CREATE TABLE product_option_groups (
    product_id TEXT NOT NULL REFERENCES products (id),
    group_id TEXT NOT NULL REFERENCES option_groups (id),
    sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT product_option_groups_sort_order_valid CHECK (sort_order >= 0),
    PRIMARY KEY (product_id, group_id)
);

CREATE INDEX product_option_groups_group_idx ON product_option_groups (group_id);

SELECT align_money_columns();

-- The frozen render document gains an optional `options` part on a line that
-- has them: [{"group": "Milk", "name": "Oat milk", "price": "3.00"}]. Lines
-- without options render exactly as before, so every earlier render document
-- and its digest is unchanged. Verbatim copy of the 0092 builder otherwise.
CREATE OR REPLACE FUNCTION build_document_render_snapshot(target_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
WITH scale AS (
    SELECT business_money_scale() AS places
), facts AS (
    SELECT d.*, i.snapshot_version, i.issuer, i.customer,
           i.tax_status AS issue_tax_status, i.tax_applied AS issue_tax_applied, i.accepted_offer,
           i.issuer_presentation AS issue_issuer_presentation, scale.places,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind<>'account'),0),scale.places) AS gross,
           round(COALESCE((SELECT SUM(dl.line_amount) FROM document_lines dl
                     WHERE dl.document_id=d.id AND dl.line_kind='account'),0),scale.places) AS discount,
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
        ELSE gross-discount END,places) AS total FROM facts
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
        FROM document_lines dl WHERE dl.document_id=t.id AND dl.line_kind<>'account'),'[]'::jsonb),
    'amounts',jsonb_build_object('subtotal',t.gross::text,
        'discount',CASE WHEN t.doc_type='sale_return' THEN round(t.gross-t.total,t.places)::text ELSE t.discount::text END,
        'tax',round(0::numeric,t.places)::text,'total',t.total::text),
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
