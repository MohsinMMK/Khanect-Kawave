-- Shop country, time zone and currency (reserved 0092). Each shop has a country (ISO 3166-1
-- alpha-2), an IANA time zone and a book currency (ISO 4217) with that
-- currency's minor units. Existing shops keep Qatar, Asia/Qatar and QAR at
-- scale 2, so every existing row, sealed render document and digest stays
-- byte-for-byte as it was. Persisted instants stay UTC; the zone only
-- decides business dates and display.

ALTER TABLE shop_settings
    ADD COLUMN country_code TEXT NOT NULL DEFAULT 'QA'
        CONSTRAINT shop_settings_country_code_valid CHECK (country_code ~ '^[A-Z]{2}$'),
    ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'Asia/Qatar'
        CONSTRAINT shop_settings_time_zone_valid CHECK (char_length(time_zone) BETWEEN 1 AND 64);
-- One currency per shop. The server checks the currency against the country
-- list; the database keeps the shape and the supported minor units.
ALTER TABLE shop_settings
    DROP CONSTRAINT shop_settings_base_currency_check,
    DROP CONSTRAINT shop_settings_money_scale_check,
    ADD CONSTRAINT shop_settings_base_currency_valid CHECK (base_currency ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT shop_settings_money_scale_valid CHECK (money_scale IN (0, 2, 3));

-- The shop's country settings for SQL. Business dates are
-- `(instant AT TIME ZONE business_time_zone())::date`. Every schema-local
-- query and function reads these instead of a fixed zone or currency. Before
-- seeding creates the settings row they answer with the Qatar defaults.
CREATE FUNCTION business_time_zone() RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT time_zone FROM shop_settings WHERE id = 1), 'Asia/Qatar')
$$;
CREATE FUNCTION business_currency() RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT base_currency FROM shop_settings WHERE id = 1), 'QAR')
$$;
CREATE FUNCTION business_money_scale() RETURNS INTEGER LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT money_scale::integer FROM shop_settings WHERE id = 1), 2)
$$;

-- Any economic fact, legacy or dated, fixes the book currency.
CREATE FUNCTION business_has_postings() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM journals)
        OR EXISTS (SELECT 1 FROM documents WHERE status <> 'draft')
        OR EXISTS (SELECT 1 FROM stock_cost_events)
        OR EXISTS (SELECT 1 FROM recorded_settlements)
        OR EXISTS (SELECT 1 FROM cash_sessions WHERE opening_cash <> 0)
        OR EXISTS (SELECT 1 FROM transaction_date_cursor
                   WHERE last_date IS NOT NULL OR last_sequence > 0)
$$;

-- Money columns are NUMERIC(20, s) at the shop's minor units s, so stored
-- money and its text form keep the book scale exactly as NUMERIC(20, 2) did
-- for QAR. A money column is any NUMERIC(20, 0..3) column of this schema
-- (quantities and unit costs are NUMERIC(20, 4)). `promotions.discount_value`
-- holds a percentage or a fixed amount, so it keeps at least 2 places. A new
-- money column is added as NUMERIC(20, 2) and its migration ends with
-- `SELECT align_money_columns();`.
CREATE FUNCTION align_money_columns() RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE target INTEGER := business_money_scale();
        change RECORD;
BEGIN
    FOR change IN
        SELECT c.relname AS table_name,
               string_agg(format('ALTER COLUMN %I TYPE NUMERIC(20, %s)', a.attname,
                   CASE WHEN (c.relname, a.attname) = ('promotions', 'discount_value')
                        THEN GREATEST(2, target) ELSE target END), ', ' ORDER BY a.attnum) AS alterations
        FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
        WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r'
          AND a.attnum > 0 AND NOT a.attisdropped
          AND a.atttypid = 'numeric'::regtype AND a.atttypmod >= 4
          AND ((a.atttypmod - 4) >> 16) = 20
          AND ((a.atttypmod - 4) & 65535) BETWEEN 0 AND 3
          AND ((a.atttypmod - 4) & 65535) <> CASE
                WHEN (c.relname, a.attname) = ('promotions', 'discount_value')
                THEN GREATEST(2, target) ELSE target END
        GROUP BY c.relname ORDER BY c.relname
    LOOP
        EXECUTE format('ALTER TABLE %I %s', change.table_name, change.alterations);
    END LOOP;
END;
$$;

-- Two money checks pinned scale 2; the column type now owns the scale.
ALTER TABLE purchase_order_lines
    DROP CONSTRAINT purchase_order_lines_unit_cost_check,
    ADD CONSTRAINT purchase_order_lines_unit_cost_check CHECK (unit_cost > 0);
ALTER TABLE sales_work_lines
    DROP CONSTRAINT sales_work_lines_unit_price_check,
    ADD CONSTRAINT sales_work_lines_unit_price_check CHECK (unit_price > 0);

-- The zone must be one the database knows. Once the shop has its first
-- posting these are fixed: the currency and minor units because every
-- stored amount is in them, and the country and zone because business dates
-- already decided would move. Before that, a change re-aligns every money
-- column to the new minor units.
CREATE FUNCTION guard_shop_locale() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.time_zone IS DISTINCT FROM OLD.time_zone
       AND NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
        RAISE EXCEPTION 'unknown time zone %', NEW.time_zone
            USING ERRCODE = '23514', CONSTRAINT = 'shop_settings_time_zone_known';
    END IF;
    IF (NEW.country_code, NEW.time_zone, NEW.base_currency, NEW.money_scale)
       IS DISTINCT FROM (OLD.country_code, OLD.time_zone, OLD.base_currency, OLD.money_scale)
       AND business_has_postings() THEN
        RAISE EXCEPTION 'the shop country, time zone and book currency are fixed after the first posting'
            USING ERRCODE = '23514', CONSTRAINT = 'shop_settings_locale_locked';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER shop_settings_locale_guard
    BEFORE UPDATE OF country_code, time_zone, base_currency, money_scale ON shop_settings
    FOR EACH ROW EXECUTE FUNCTION guard_shop_locale();

CREATE FUNCTION apply_shop_money_scale() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.money_scale IS DISTINCT FROM OLD.money_scale THEN
        PERFORM align_money_columns();
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER shop_settings_money_scale_applied
    AFTER UPDATE OF money_scale ON shop_settings
    FOR EACH ROW EXECUTE FUNCTION apply_shop_money_scale();

-- Documents carry the book currency; a document in another currency is
-- refused when it is written or posted.
ALTER TABLE documents
    DROP CONSTRAINT documents_currency_check,
    ALTER COLUMN currency SET DEFAULT business_currency(),
    ADD CONSTRAINT documents_currency_valid CHECK (currency ~ '^[A-Z]{3}$');
CREATE FUNCTION guard_document_currency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status <> 'draft' AND NEW.currency IS DISTINCT FROM business_currency() THEN
        RAISE EXCEPTION 'document currency % is not the book currency', NEW.currency
            USING ERRCODE = '23514', CONSTRAINT = 'documents_currency_is_book_currency';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER documents_currency_guard
    BEFORE INSERT OR UPDATE OF status, currency ON documents
    FOR EACH ROW EXECUTE FUNCTION guard_document_currency();

-- The three economic-date functions that fixed Asia/Qatar (0072
-- bind_economic_transaction_date, 0081 guard_document_payment_terms_override,
-- 0084 economic_date_window) are rebuilt from their current definitions with
-- the zone literal replaced by `business_time_zone()` and nothing else.
-- The one-off 0072 cursor seed ran under Qatar, the zone of every shop then.
DO $$
DECLARE target RECORD;
        rebuilt TEXT[] := ARRAY[]::TEXT[];
BEGIN
    FOR target IN
        SELECT p.oid, p.proname FROM pg_proc p
        WHERE p.pronamespace = current_schema()::regnamespace
          AND p.prosrc LIKE '%''Asia/Qatar''%' AND p.proname <> 'business_time_zone'
        ORDER BY p.proname
    LOOP
        EXECUTE replace(pg_get_functiondef(target.oid), '''Asia/Qatar''', 'business_time_zone()');
        rebuilt := rebuilt || target.proname::text;
    END LOOP;
    IF rebuilt IS DISTINCT FROM ARRAY['bind_economic_transaction_date', 'economic_date_window',
                                      'guard_document_payment_terms_override'] THEN
        RAISE EXCEPTION 'unexpected zone-fixed functions: %', rebuilt;
    END IF;
END;
$$;

-- Verbatim copy of the 0081 builder with the money scale read from the shop:
-- `::numeric(20,2)` becomes `round(..., business_money_scale())` and the tax
-- amount is zero at that scale. At scale 2 both give exactly the 0081 text.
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
