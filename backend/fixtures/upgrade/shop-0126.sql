--
-- PostgreSQL database dump
--


-- Dumped from database version 18.6 (Debian 18.6-1.pgdg13+2)
-- Dumped by pg_dump version 18.6 (Debian 18.6-1.pgdg13+2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: kawave_control; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA kawave_control;


--
-- Name: console_audit_append_only(); Type: FUNCTION; Schema: kawave_control; Owner: -
--

CREATE FUNCTION kawave_control.console_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'console_audit is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;


--
-- Name: console_shop_notes_keep(); Type: FUNCTION; Schema: kawave_control; Owner: -
--

CREATE FUNCTION kawave_control.console_shop_notes_keep() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.note_id = OLD.note_id
           AND NEW.business_id = OLD.business_id
           AND NEW.author_operator_id = OLD.author_operator_id
           AND NEW.body = OLD.body
           AND NEW.created_at = OLD.created_at THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'console_shop_notes keeps every note; only pinned may change'
        USING ERRCODE = 'insufficient_privilege';
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: document_corrections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_corrections (
    id text NOT NULL,
    document_id text NOT NULL,
    revision integer NOT NULL,
    corrected_by_user_id text NOT NULL,
    reason text NOT NULL,
    before_facts jsonb NOT NULL,
    after_facts jsonb NOT NULL,
    created_txid bigint DEFAULT txid_current() NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_corrections_after_facts_check CHECK ((jsonb_typeof(after_facts) = 'object'::text)),
    CONSTRAINT document_corrections_before_facts_check CHECK ((jsonb_typeof(before_facts) = 'object'::text)),
    CONSTRAINT document_corrections_changes CHECK ((before_facts <> after_facts)),
    CONSTRAINT document_corrections_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT document_corrections_reason_valid CHECK ((((char_length(reason) >= 1) AND (char_length(reason) <= 500)) AND (btrim(reason) <> ''::text))),
    CONSTRAINT document_corrections_revision_check CHECK ((revision >= 2))
);


--
-- Name: active_document_correction(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.active_document_correction(target_document text) RETURNS SETOF public.document_corrections
    LANGUAGE sql STABLE
    AS $$
    SELECT * FROM document_corrections
    WHERE id = NULLIF(current_setting('khanect.document_correction', true), '')
      AND document_id = target_document
      AND created_txid = txid_current();
$$;


--
-- Name: align_money_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.align_money_columns() RETURNS void
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: apply_shop_money_scale(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.apply_shop_money_scale() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.money_scale IS DISTINCT FROM OLD.money_scale THEN
        PERFORM align_money_columns();
    END IF;
    RETURN NULL;
END;
$$;


--
-- Name: bind_economic_transaction_date(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bind_economic_transaction_date() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c transaction_date_cursor%ROWTYPE;
        parent_date DATE; parent_sequence BIGINT; source_date DATE;
        period_start DATE; period_end DATE; period_status TEXT;
BEGIN
    -- Explicit operational exceptions. Drafts are not economic postings.
    IF TG_TABLE_NAME = 'documents' THEN
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status <> 'draft' OR NEW.status NOT IN ('posted','reversed') THEN RETURN NEW; END IF;
        END IF;
        IF NEW.status = 'draft' OR NEW.doc_type = 'warranty_claim' THEN RETURN NEW; END IF;
    ELSIF TG_TABLE_NAME = 'cash_sessions' THEN
        IF NEW.opening_cash = 0 THEN RETURN NEW; END IF;
    END IF;
    SELECT * INTO STRICT c FROM transaction_date_cursor WHERE singleton FOR UPDATE;
    IF c.admitted_txid IS DISTINCT FROM txid_current() OR c.admitted_date IS NULL
        OR c.admitted_actor IS NULL OR c.admitted_sequence IS NULL THEN
        RAISE EXCEPTION 'economic writer missing root transaction date admission' USING ERRCODE='23514';
    END IF;
    IF c.last_date IS NOT NULL AND c.admitted_date < c.last_date THEN
        RAISE EXCEPTION 'economic date precedes chronology watermark' USING ERRCODE='23514';
    END IF;
    IF c.admitted_date > (clock_timestamp() AT TIME ZONE business_time_zone())::date THEN
        RAISE EXCEPTION 'economic date is in the future' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME IN ('documents','journals') THEN
        SELECT starts_on,ends_on,status INTO period_start,period_end,period_status
            FROM accounting_periods WHERE id=NEW.period_id;
        IF period_status IS DISTINCT FROM 'open' OR c.admitted_date NOT BETWEEN period_start AND period_end THEN
            RAISE EXCEPTION 'transaction date requires a matching open accounting period' USING ERRCODE='23514';
        END IF;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
        IF NEW.posted_by_user_id IS DISTINCT FROM c.admitted_actor THEN
            RAISE EXCEPTION 'economic actor mismatch' USING ERRCODE='23514';
        END IF;
        IF NEW.originating_document_id IS NOT NULL THEN
            SELECT COALESCE(transaction_date,(posted_at AT TIME ZONE business_time_zone())::date)
                INTO source_date FROM documents WHERE id=NEW.originating_document_id;
            IF source_date > c.admitted_date THEN RAISE EXCEPTION 'transaction precedes origin' USING ERRCODE='23514'; END IF;
        END IF;
        NEW.backdate_reason := c.admitted_reason;
    ELSIF TG_TABLE_NAME IN ('journals','stock_cost_events','allocations','recorded_settlements') THEN
      IF NEW.document_id IS NOT NULL THEN
        SELECT transaction_date,transaction_sequence INTO parent_date,parent_sequence FROM documents WHERE id=NEW.document_id;
        IF parent_date IS DISTINCT FROM c.admitted_date OR parent_sequence IS DISTINCT FROM c.admitted_sequence THEN
            RAISE EXCEPTION 'economic child requires parent transaction date context' USING ERRCODE='23514';
        END IF;
      END IF;
    END IF;
    IF TG_TABLE_NAME = 'allocations' THEN
        IF NEW.document_id IS NULL THEN RAISE EXCEPTION 'allocation requires dated command document' USING ERRCODE='23514'; END IF;
        SELECT MAX(COALESCE(d.transaction_date,(d.posted_at AT TIME ZONE business_time_zone())::date)) INTO source_date
            FROM subledger_entries e JOIN documents d ON d.id=e.document_id
            WHERE e.id IN (NEW.source_entry_id,NEW.target_entry_id);
        IF source_date > c.admitted_date THEN RAISE EXCEPTION 'allocation precedes consumed source or target' USING ERRCODE='23514'; END IF;
    END IF;
    NEW.transaction_date := c.admitted_date;
    NEW.transaction_sequence := c.admitted_sequence;
    NEW.transaction_date_source := c.admitted_source;
    IF c.last_sequence < c.admitted_sequence THEN
        INSERT INTO audit_events(id,actor_user_id,action,entity_type,entity_id,payload)
        VALUES(gen_random_uuid()::text,c.admitted_actor,'transaction_date.post','economic_command',c.admitted_sequence::text,
            jsonb_build_object('transaction_date',c.admitted_date,'transaction_sequence',c.admitted_sequence,
                'transaction_date_source',c.admitted_source,'backdate_reason',c.admitted_reason));
    END IF;
    UPDATE transaction_date_cursor SET last_date=c.admitted_date,last_sequence=c.admitted_sequence WHERE singleton;
    RETURN NEW;
END;
$$;


--
-- Name: build_document_render_snapshot(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.build_document_render_snapshot(target_id text) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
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


--
-- Name: business_currency(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.business_currency() RETURNS text
    LANGUAGE sql STABLE
    AS $$
    SELECT COALESCE((SELECT base_currency FROM shop_settings WHERE id = 1), 'QAR')
$$;


--
-- Name: business_has_postings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.business_has_postings() RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT EXISTS (SELECT 1 FROM journals)
        OR EXISTS (SELECT 1 FROM documents WHERE status <> 'draft')
        OR EXISTS (SELECT 1 FROM stock_cost_events)
        OR EXISTS (SELECT 1 FROM recorded_settlements)
        OR EXISTS (SELECT 1 FROM cash_sessions WHERE opening_cash <> 0)
        OR EXISTS (SELECT 1 FROM transaction_date_cursor
                   WHERE last_date IS NOT NULL OR last_sequence > 0)
$$;


--
-- Name: business_money_scale(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.business_money_scale() RETURNS integer
    LANGUAGE sql STABLE
    AS $$
    SELECT COALESCE((SELECT money_scale::integer FROM shop_settings WHERE id = 1), 2)
$$;


--
-- Name: business_time_zone(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.business_time_zone() RETURNS text
    LANGUAGE sql STABLE
    AS $$
    SELECT COALESCE((SELECT time_zone FROM shop_settings WHERE id = 1), 'Asia/Qatar')
$$;


--
-- Name: capture_audit_actor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.capture_audit_actor() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.actor_snapshot := COALESCE((SELECT jsonb_build_object(
        'provenance','recorded_at_event','user_id',u.id,'username',u.username,'role',u.role)
        FROM users u WHERE u.id=NEW.actor_user_id),
        jsonb_build_object('provenance','unavailable','user_id',NEW.actor_user_id));
    RETURN NEW;
END;
$$;


--
-- Name: check_journal_balanced(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_journal_balanced() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    total_debit NUMERIC;
    total_credit NUMERIC;
BEGIN
    -- A party re-link (0084) leaves the amounts alone: skip it, so a legacy
    -- journal that never balanced can still have its party corrected.
    IF TG_OP = 'UPDATE'
        AND NEW.journal_id = OLD.journal_id
        AND NEW.debit_amount IS NOT DISTINCT FROM OLD.debit_amount
        AND NEW.credit_amount IS NOT DISTINCT FROM OLD.credit_amount THEN
        RETURN NULL;
    END IF;
    SELECT COALESCE(SUM(debit_amount), 0), COALESCE(SUM(credit_amount), 0)
    INTO total_debit, total_credit
    FROM journal_lines
    WHERE journal_id = NEW.journal_id;
    IF total_debit <> total_credit THEN
        RAISE EXCEPTION 'journal % does not balance', NEW.journal_id
            USING ERRCODE = '23514',
                  CONSTRAINT = 'journal_lines_balanced';
    END IF;
    RETURN NULL;
END;
$$;


--
-- Name: document_delivery_attempt_retained(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.document_delivery_attempt_retained() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL THEN
        RAISE EXCEPTION 'delivery attempt is retained' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id,NEW.delivery_id,NEW.ordinal,NEW.claim_version,NEW.lease_owner,NEW.dedupe_key,NEW.created_at)
       IS DISTINCT FROM
       (OLD.id,OLD.delivery_id,OLD.ordinal,OLD.claim_version,OLD.lease_owner,OLD.dedupe_key,OLD.created_at)
    THEN RAISE EXCEPTION 'delivery attempt input is immutable' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;


--
-- Name: document_delivery_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.document_delivery_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'immutable document delivery record' USING ERRCODE = '23514'; END;
$$;


--
-- Name: document_delivery_input_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.document_delivery_input_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'delivery source is retained' USING ERRCODE = '23514'; END IF;
    IF (NEW.id,NEW.business_id,NEW.document_id,NEW.actor_id,NEW.idempotency_key,NEW.request_hash,
        NEW.snapshot_version,NEW.snapshot_checksum,NEW.render_snapshot,NEW.input_checksum,
        NEW.template,NEW.template_version,NEW.paper,NEW.recipient_email,NEW.recipient_name,
        NEW.purpose,NEW.quote_grant_id,NEW.quote_revision,NEW.max_attempts,NEW.created_at)
       IS DISTINCT FROM
       (OLD.id,OLD.business_id,OLD.document_id,OLD.actor_id,OLD.idempotency_key,OLD.request_hash,
        OLD.snapshot_version,OLD.snapshot_checksum,OLD.render_snapshot,OLD.input_checksum,
        OLD.template,OLD.template_version,OLD.paper,OLD.recipient_email,OLD.recipient_name,
        OLD.purpose,OLD.quote_grant_id,OLD.quote_revision,OLD.max_attempts,OLD.created_at)
    THEN RAISE EXCEPTION 'delivery input is immutable' USING ERRCODE = '23514'; END IF;
    IF NEW.sealed_notification IS DISTINCT FROM OLD.sealed_notification AND NEW.sealed_notification IS NOT NULL
    THEN RAISE EXCEPTION 'sealed notification may only be purged' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
END;
$$;


--
-- Name: document_recorded_customer_name(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.document_recorded_customer_name(target_document text) RETURNS text
    LANGUAGE sql STABLE
    AS $$
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM document_render_revisions rv WHERE rv.document_id = target_document)
        THEN (SELECT rv.render_document->'customer'->>'name' FROM document_render_revisions rv
              WHERE rv.document_id = target_document ORDER BY rv.revision DESC LIMIT 1)
        ELSE (SELECT i.customer->>'name' FROM document_issue_snapshots i
              WHERE i.document_id = target_document)
    END;
$$;


--
-- Name: economic_date_window(bigint, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.economic_date_window(posting_sequence bigint, anchor date, target_period text, OUT earliest date, OUT latest date) RETURNS record
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE period_start DATE; period_end DATE; period_status TEXT;
        previous_date DATE; next_date DATE;
        today DATE := (clock_timestamp() AT TIME ZONE business_time_zone())::date;
BEGIN
    IF posting_sequence IS NULL OR anchor IS NULL OR target_period IS NULL THEN RETURN; END IF;
    SELECT starts_on, ends_on, status INTO period_start, period_end, period_status
        FROM accounting_periods WHERE id = target_period;
    IF period_status IS DISTINCT FROM 'open' THEN RETURN; END IF;
    SELECT MAX(day) INTO previous_date FROM (
        (SELECT transaction_date AS day FROM documents
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM journals
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM stock_cost_events
         WHERE transaction_date <= anchor AND transaction_sequence < posting_sequence
         ORDER BY transaction_date DESC, transaction_sequence DESC LIMIT 1)
        UNION ALL
        SELECT MAX(transaction_date) FROM cash_sessions WHERE transaction_sequence < posting_sequence
        UNION ALL
        SELECT MAX((posted_at AT TIME ZONE business_time_zone())::date) FROM journals
        WHERE transaction_sequence IS NULL
    ) prior;
    SELECT MIN(day) INTO next_date FROM (
        (SELECT transaction_date AS day FROM documents
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM journals
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        (SELECT transaction_date FROM stock_cost_events
         WHERE transaction_date >= anchor AND transaction_sequence > posting_sequence
         ORDER BY transaction_date, transaction_sequence LIMIT 1)
        UNION ALL
        SELECT MIN(transaction_date) FROM cash_sessions WHERE transaction_sequence > posting_sequence
    ) later;
    earliest := GREATEST(period_start, previous_date);
    latest := LEAST(period_end, today, next_date);
    IF earliest > latest THEN earliest := NULL; latest := NULL; END IF;
END;
$$;


--
-- Name: enforce_catalog_pack_variant_configuration(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_catalog_pack_variant_configuration() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    variant_tracking_mode TEXT;
    variant_base_unit_id TEXT;
    variant_precision TEXT;
BEGIN
    SELECT tracking_mode, base_unit_id, stock_precision_class
    INTO variant_tracking_mode, variant_base_unit_id, variant_precision
    FROM variants
    WHERE id = NEW.variant_id
    FOR SHARE;

    IF NOT FOUND
       OR variant_tracking_mode <> 'quantity'
       OR variant_base_unit_id IS NULL
       OR variant_precision IS NULL THEN
        RAISE EXCEPTION 'pack versions require an explicitly configured quantity variant'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_configured_quantity_variant';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: enforce_referenced_base_unit_active(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_referenced_base_unit_active() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.is_active AND NOT NEW.is_active
       AND EXISTS (SELECT 1 FROM variants WHERE base_unit_id = OLD.id) THEN
        RAISE EXCEPTION 'referenced base unit cannot be deactivated'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_base_units_referenced_active';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: enforce_variant_base_unit_assignment(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_variant_base_unit_assignment() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    unit_active BOOLEAN;
BEGIN
    IF NEW.base_unit_id IS NOT NULL THEN
        SELECT is_active INTO unit_active
        FROM catalog_base_units
        WHERE id = NEW.base_unit_id
        FOR SHARE;

        IF NOT FOUND OR NOT unit_active THEN
            RAISE EXCEPTION 'base unit must exist and be active'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'variants_base_unit_active_check';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
       AND (EXISTS (SELECT 1 FROM stock_cost_events WHERE variant_id = OLD.id)
            OR EXISTS (SELECT 1 FROM document_lines WHERE variant_id = OLD.id)
            OR EXISTS (SELECT 1 FROM catalog_pack_versions WHERE variant_id = OLD.id)) THEN
        RAISE EXCEPTION 'catalog quantity semantics cannot change after quantity history exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_base_unit_history_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
       AND EXISTS (
           SELECT 1 FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
           WHERE pol.variant_id = OLD.id AND po.status = 'confirmed'
             AND COALESCE((SELECT SUM(porl.quantity)
                           FROM purchase_order_receipt_lines porl
                           WHERE porl.purchase_order_line_id = pol.id), 0) < pol.quantity
       ) THEN
        RAISE EXCEPTION 'receiving semantics cannot change while a confirmed purchase order is outstanding'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_purchase_order_receiving_semantics_lock';
    END IF;

    IF TG_OP = 'UPDATE'
       AND (NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
            OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
            OR NEW.required_identifier_kind IS DISTINCT FROM OLD.required_identifier_kind
            OR (NEW.stock_precision_class IS DISTINCT FROM OLD.stock_precision_class
                AND OLD.stock_precision_class IS NOT NULL))
       AND EXISTS (
           SELECT 1 FROM sales_work_lines swl
           JOIN sales_work_items swi ON swi.id = swl.work_item_id
           WHERE swl.variant_id = OLD.id
             AND swi.status IN ('accepted', 'partially_fulfilled')
             AND COALESCE((SELECT SUM(swfl.quantity)
                           FROM sales_work_fulfillment_lines swfl
                           WHERE swfl.work_line_id = swl.id), 0) < swl.quantity
       ) THEN
        RAISE EXCEPTION 'sale fulfillment semantics cannot change while an accepted sales order is outstanding'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_sales_order_fulfillment_semantics_lock';
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: forbid_invoice_draft_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_invoice_draft_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'invoice drafts are discarded, never truncated' USING ERRCODE = '23514';
END;
$$;


--
-- Name: forbid_kitchen_ticket_line_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_kitchen_ticket_line_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'kitchen ticket lines never change' USING ERRCODE = '23514';
END;
$$;


--
-- Name: forbid_ledger_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_ledger_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;


--
-- Name: forbid_pos_held_cart_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_pos_held_cart_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'POS held carts are discarded, never truncated' USING ERRCODE = '23514';
END;
$$;


--
-- Name: forbid_posted_document_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_posted_document_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c document_corrections%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('posted', 'reversed') THEN
            RAISE EXCEPTION 'posted documents are immutable';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.status IN ('posted', 'reversed') THEN
        IF OLD.status = 'posted' AND OLD.doc_type = 'sale' THEN
            SELECT * INTO c FROM active_document_correction(OLD.id);
            IF FOUND
               AND OLD.party_id IS NOT DISTINCT FROM c.before_facts->>'party_id'
               AND NEW.party_id IS NOT DISTINCT FROM c.after_facts->>'party_id'
               AND OLD.transaction_date IS NOT DISTINCT FROM (c.before_facts->>'invoice_date')::date
               AND NEW.transaction_date IS NOT DISTINCT FROM (c.after_facts->>'invoice_date')::date
               AND (to_jsonb(NEW) - ARRAY['party_id','transaction_date','transaction_date_source'])
                   = (to_jsonb(OLD) - ARRAY['party_id','transaction_date','transaction_date_source']) THEN
                RETURN NEW;
            END IF;
        END IF;
        RAISE EXCEPTION 'posted documents are immutable';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: forbid_purchase_order_receipt_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_purchase_order_receipt_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'posted purchase-order receipts are immutable';
END;
$$;


--
-- Name: forbid_transaction_date_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.forbid_transaction_date_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c document_corrections%ROWTYPE; target_document TEXT; parent documents%ROWTYPE;
        bounds RECORD;
BEGIN
    IF TG_TABLE_NAME = 'documents' THEN
        IF OLD.status = 'draft' AND NEW.status IN ('posted','reversed') THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
      IF NEW.backdate_reason IS DISTINCT FROM OLD.backdate_reason THEN
        RAISE EXCEPTION 'transaction date reason is immutable' USING ERRCODE='23514';
      END IF;
    END IF;
    IF (NEW.transaction_date,NEW.transaction_sequence,NEW.transaction_date_source) IS NOT DISTINCT FROM
       (OLD.transaction_date,OLD.transaction_sequence,OLD.transaction_date_source) THEN
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME = 'documents' THEN
        target_document := OLD.id;
    ELSIF TG_TABLE_NAME IN ('journals','stock_cost_events') THEN
        target_document := OLD.document_id;
    ELSIF TG_TABLE_NAME = 'recorded_settlements'
          AND OLD.method IN ('bank_transfer','on_account') AND OLD.cash_session_id IS NULL THEN
        target_document := OLD.document_id;
    END IF;
    IF target_document IS NOT NULL THEN
        SELECT * INTO c FROM active_document_correction(target_document);
        IF FOUND THEN
            SELECT * INTO parent FROM documents WHERE id = target_document;
            SELECT * INTO bounds FROM economic_date_window(
                OLD.transaction_sequence, OLD.transaction_date, parent.period_id);
            IF OLD.transaction_date = (c.before_facts->>'invoice_date')::date
               AND NEW.transaction_date = (c.after_facts->>'invoice_date')::date
               AND NEW.transaction_sequence IS NOT DISTINCT FROM OLD.transaction_sequence
               AND OLD.transaction_sequence = parent.transaction_sequence
               AND NEW.transaction_date_source = 'explicit'
               AND NEW.transaction_date BETWEEN bounds.earliest AND bounds.latest THEN
                IF TG_TABLE_NAME = 'documents' THEN
                    UPDATE transaction_date_cursor
                    SET last_date = GREATEST(last_date, NEW.transaction_date) WHERE singleton;
                END IF;
                RETURN NEW;
            END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'transaction date facts are immutable' USING ERRCODE='23514';
END;
$$;


--
-- Name: guard_calendar_event(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_calendar_event() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'calendar events are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed calendar events are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
        RAISE EXCEPTION 'calendar event identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_cash_session_z_reports(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_cash_session_z_reports() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM cash_sessions
        WHERE id = NEW.session_id AND status = 'closed'
    ) THEN
        RAISE EXCEPTION 'a Z report is only written for a closed till' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_correction_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_correction_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE latest INTEGER;
BEGIN
    IF NEW.created_txid IS DISTINCT FROM txid_current() THEN
        RAISE EXCEPTION 'document correction must be written by its own transaction' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_render_snapshots r ON r.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale' AND d.status = 'posted'
    ) THEN
        RAISE EXCEPTION 'only a sealed posted sale can be corrected' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(MAX(revision), 1) INTO latest
        FROM document_corrections WHERE document_id = NEW.document_id;
    IF NEW.revision <> latest + 1 THEN
        RAISE EXCEPTION 'document correction must be the next revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_currency(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_currency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.status <> 'draft' AND NEW.currency IS DISTINCT FROM business_currency() THEN
        RAISE EXCEPTION 'document currency % is not the book currency', NEW.currency
            USING ERRCODE = '23514', CONSTRAINT = 'documents_currency_is_book_currency';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_issue_presentation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_issue_presentation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
    ) THEN
        RAISE EXCEPTION 'presentation is only captured for an issued sale' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document presentation is sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_issue_sale_channels(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_issue_sale_channels() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
    ) THEN
        RAISE EXCEPTION 'a sale channel is only captured for an issued sale' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document sale channel is sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_issue_service_facts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_issue_service_facts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
    ) THEN
        RAISE EXCEPTION 'service facts are only captured for an issued sale' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document service facts are sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_document_payment_terms_override(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_payment_terms_override() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        JOIN parties p ON p.id = d.party_id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
          AND i.accepted_offer IS NULL AND p.is_customer
          AND NEW.due_on = COALESCE(d.transaction_date, (d.posted_at AT TIME ZONE business_time_zone())::date)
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
$$;


--
-- Name: guard_document_render_revision_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_document_render_revision_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM active_document_correction(NEW.document_id) c
        WHERE c.id = NEW.correction_id AND c.revision = NEW.revision
    ) THEN
        RAISE EXCEPTION 'render revision requires its active correction' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_invoice_draft(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_invoice_draft() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice drafts are discarded, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'open' THEN
        RAISE EXCEPTION 'closed invoice drafts are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
        RAISE EXCEPTION 'invoice draft version must advance by one' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.created_by_user_id, NEW.idempotency_key, NEW.payload_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.created_by_user_id, OLD.idempotency_key, OLD.payload_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'invoice draft identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_invoice_share_link(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_invoice_share_link() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'invoice share links are revoked, never deleted' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.token_hash, NEW.business_id, NEW.document_id, NEW.snapshot_version,
        NEW.render_document_sha256, NEW.expires_at, NEW.created_by_user_id,
        NEW.idempotency_key, NEW.request_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.token_hash, OLD.business_id, OLD.document_id, OLD.snapshot_version,
        OLD.render_document_sha256, OLD.expires_at, OLD.created_by_user_id,
        OLD.idempotency_key, OLD.request_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'invoice share link identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.revoked_at IS NOT NULL
       AND (NEW.revoked_at, NEW.revoked_by_user_id) IS DISTINCT FROM (OLD.revoked_at, OLD.revoked_by_user_id) THEN
        RAISE EXCEPTION 'invoice share link revocation is final' USING ERRCODE = '23514';
    END IF;
    IF NEW.view_count < OLD.view_count OR NEW.download_count < OLD.download_count
       OR NEW.first_viewed_at IS DISTINCT FROM COALESCE(OLD.first_viewed_at, NEW.first_viewed_at) THEN
        RAISE EXCEPTION 'invoice share link counters only advance' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_journal_line_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_journal_line_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c document_corrections%ROWTYPE; target_document TEXT;
BEGIN
    SELECT document_id INTO target_document FROM journals WHERE id = OLD.journal_id;
    IF target_document IS NOT NULL THEN
        SELECT * INTO c FROM active_document_correction(target_document);
        IF FOUND
           AND OLD.party_id IS NOT NULL
           AND OLD.party_id = c.before_facts->>'party_id'
           AND NEW.party_id = c.after_facts->>'party_id'
           AND (to_jsonb(NEW) - 'party_id') = (to_jsonb(OLD) - 'party_id') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;


--
-- Name: guard_journal_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_journal_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.document_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM active_document_correction(OLD.document_id))
       AND (to_jsonb(NEW) - ARRAY['transaction_date','transaction_date_source'])
           = (to_jsonb(OLD) - ARRAY['transaction_date','transaction_date_source']) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'posted ledger rows are immutable';
END;
$$;


--
-- Name: guard_kitchen_ticket(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_kitchen_ticket() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'kitchen tickets are kept' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.held_cart_id, NEW.held_cart_version, NEW.document_id, NEW.station,
        NEW.order_number, NEW.order_type, NEW.table_label, NEW.guests, NEW.customer_name,
        NEW.created_by_user_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.held_cart_id, OLD.held_cart_version, OLD.document_id, OLD.station,
        OLD.order_number, OLD.order_type, OLD.table_label, OLD.guests, OLD.customer_name,
        OLD.created_by_user_id, OLD.created_at) THEN
        RAISE EXCEPTION 'a kitchen ticket keeps what it says' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_party_note(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_party_note() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed party notes are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id OR NEW.party_id <> OLD.party_id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
        RAISE EXCEPTION 'party note identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF (NEW.body <> OLD.body OR NEW.follow_up_on IS DISTINCT FROM OLD.follow_up_on)
       AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at THEN
        RAISE EXCEPTION 'party note edits must record who edited and when' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_pos_held_cart(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_pos_held_cart() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'POS held carts are discarded, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'open' THEN
        RAISE EXCEPTION 'closed POS held carts are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN
        RAISE EXCEPTION 'POS held cart version must advance by one' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.created_by_user_id, NEW.idempotency_key, NEW.payload_hash, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.created_by_user_id, OLD.idempotency_key, OLD.payload_hash, OLD.created_at) THEN
        RAISE EXCEPTION 'POS held cart identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_pos_held_cart_order_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_pos_held_cart_order_number() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.order_number IS NOT NULL
       AND (NEW.order_number, NEW.order_business_date)
           IS DISTINCT FROM (OLD.order_number, OLD.order_business_date) THEN
        RAISE EXCEPTION 'a held order keeps its order number' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_sealed_document_line(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_sealed_document_line() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND EXISTS (
        SELECT 1 FROM document_render_snapshots WHERE document_id=OLD.document_id
    ) THEN
        RAISE EXCEPTION 'issued document lines are immutable';
    END IF;
    IF TG_OP <> 'DELETE' AND EXISTS (
        SELECT 1 FROM document_render_snapshots WHERE document_id=NEW.document_id
    ) THEN
        RAISE EXCEPTION 'issued document lines are immutable';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;


--
-- Name: guard_shop_locale(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_shop_locale() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: guard_subledger_entry_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_subledger_entry_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c document_corrections%ROWTYPE;
BEGIN
    IF (to_jsonb(NEW) - 'open_amount') = (to_jsonb(OLD) - 'open_amount') THEN RETURN NEW; END IF;
    SELECT * INTO c FROM active_document_correction(OLD.document_id);
    IF FOUND AND OLD.entry_kind = 'receivable' AND NEW.open_amount = OLD.open_amount
       AND OLD.party_id = c.before_facts->>'party_id' AND NEW.party_id = c.after_facts->>'party_id'
       AND NEW.due_on IS NOT DISTINCT FROM (c.after_facts->>'due_on')::date
       AND (NEW.due_on IS NOT DISTINCT FROM OLD.due_on
            OR NEW.payment_terms_snapshot_source = 'owner_correction'
            OR (NEW.payment_terms_snapshot_source IS NOT DISTINCT FROM OLD.payment_terms_snapshot_source
                AND NEW.payment_terms_days_snapshot IS NOT DISTINCT FROM OLD.payment_terms_days_snapshot
                AND OLD.due_on IS NOT NULL AND NEW.due_on IS NOT NULL
                AND (c.before_facts->>'invoice_date') IS NOT NULL
                AND (c.after_facts->>'invoice_date') IS NOT NULL
                AND NEW.due_on - OLD.due_on
                    = (c.after_facts->>'invoice_date')::date - (c.before_facts->>'invoice_date')::date))
       AND (to_jsonb(NEW) - ARRAY['party_id','due_on','payment_terms_days_snapshot','payment_terms_snapshot_source'])
           = (to_jsonb(OLD) - ARRAY['party_id','due_on','payment_terms_days_snapshot','payment_terms_snapshot_source']) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'subledger entry facts are immutable' USING ERRCODE = '23514';
END; $$;


--
-- Name: lock_variant_for_quantity_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.lock_variant_for_quantity_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.variant_id IS NOT NULL THEN
        PERFORM 1 FROM variants WHERE id = NEW.variant_id FOR SHARE;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: party_email_list_valid(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.party_email_list_valid(emails text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
    SELECT array_ndims(emails) = 1
       AND cardinality(emails) BETWEEN 1 AND 10
       AND NOT EXISTS (
           SELECT 1 FROM unnest(emails) AS email
           WHERE email IS NULL
              OR octet_length(email) NOT BETWEEN 3 AND 254
              OR email !~ '^[^[:space:]@]+@[^[:space:]]+$'
       )
$_$;


--
-- Name: party_phone_list_valid(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.party_phone_list_valid(phones text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
    SELECT array_ndims(phones) = 1
       AND cardinality(phones) BETWEEN 1 AND 10
       AND NOT EXISTS (
           SELECT 1 FROM unnest(phones) AS phone
           WHERE phone IS NULL
              OR char_length(phone) NOT BETWEEN 1 AND 32
              OR phone !~ '^[0-9+() .-]+$'
              OR btrim(phone) <> phone
       )
$_$;


--
-- Name: protect_catalog_pack_version_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_catalog_pack_version_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'catalog pack versions are immutable'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_immutable';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.pack_key IS DISTINCT FROM OLD.pack_key
       OR NEW.version IS DISTINCT FROM OLD.version
       OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
       OR NEW.name IS DISTINCT FROM OLD.name
       OR NEW.symbol IS DISTINCT FROM OLD.symbol
       OR NEW.stock_numerator IS DISTINCT FROM OLD.stock_numerator
       OR NEW.stock_denominator IS DISTINCT FROM OLD.stock_denominator
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'catalog pack version identity is immutable'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_immutable';
    END IF;

    IF OLD.is_active = FALSE AND NEW.is_active = TRUE
       AND (
           NEW.superseded_by_id IS NOT NULL
           OR NOT EXISTS (
               SELECT 1 FROM catalog_pack_versions predecessor
               WHERE predecessor.superseded_by_id = NEW.id
                 AND predecessor.is_active = FALSE
           )
       ) THEN
        RAISE EXCEPTION 'superseded catalog pack versions cannot be reactivated'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'catalog_pack_versions_no_reactivation';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_current_location(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_current_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    selected_location_id TEXT;
BEGIN
    IF OLD.is_active = TRUE AND NEW.is_active = FALSE THEN
        SELECT current_location_id INTO selected_location_id
        FROM shop_settings
        WHERE id = 1
        FOR KEY SHARE;

        IF selected_location_id = OLD.id THEN
            RAISE EXCEPTION 'current location cannot be inactive'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_current_active';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_invoice_followup_fact(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_invoice_followup_fact() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'invoice follow-up record is immutable' USING ERRCODE = '23514';
END;
$$;


--
-- Name: protect_purchase_order_line_snapshots(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_purchase_order_line_snapshots() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    old_parent_status TEXT;
    new_parent_status TEXT;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        SELECT status INTO old_parent_status
        FROM purchase_orders
        WHERE id = OLD.purchase_order_id
        FOR KEY SHARE;
        IF old_parent_status <> 'draft' THEN
            RAISE EXCEPTION 'purchase order lines are immutable after confirmation'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'purchase_order_lines_confirmed_immutable';
        END IF;
    END IF;

    IF TG_OP <> 'DELETE' THEN
        SELECT status INTO new_parent_status
        FROM purchase_orders
        WHERE id = NEW.purchase_order_id
        FOR KEY SHARE;
        IF new_parent_status <> 'draft' THEN
            RAISE EXCEPTION 'purchase order lines are immutable after confirmation'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'purchase_order_lines_confirmed_immutable';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_quote_immutable_fact(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_quote_immutable_fact() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'quotation approval and request history is immutable' USING ERRCODE='23514';
END;
$$;


--
-- Name: protect_quote_resource_grant(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_quote_resource_grant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'quotation grant history is immutable' USING ERRCODE='23514';
    END IF;
    IF (NEW.id,NEW.token_hash,NEW.business_id,NEW.work_item_id,NEW.revision_id,
        NEW.snapshot_hash,NEW.recipient_email,NEW.scope,NEW.channel,NEW.expires_at,
        NEW.created_by_user_id,NEW.created_at)
        IS DISTINCT FROM
       (OLD.id,OLD.token_hash,OLD.business_id,OLD.work_item_id,OLD.revision_id,
        OLD.snapshot_hash,OLD.recipient_email,OLD.scope,OLD.channel,OLD.expires_at,
        OLD.created_by_user_id,OLD.created_at)
       OR (OLD.revoked_at IS NOT NULL AND
           (NEW.revoked_at,NEW.revocation_reason) IS DISTINCT FROM (OLD.revoked_at,OLD.revocation_reason)) THEN
        RAISE EXCEPTION 'quotation grant binding is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_quote_revision_snapshot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_quote_revision_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'quotation revision history is immutable' USING ERRCODE='23514';
    END IF;
    IF (NEW.id,NEW.work_item_id,NEW.business_id,NEW.revision_number,
        NEW.issued_work_version,NEW.snapshot_hash,NEW.public_snapshot,
        NEW.expires_at,NEW.issued_by_user_id,NEW.issued_at)
       IS DISTINCT FROM
       (OLD.id,OLD.work_item_id,OLD.business_id,OLD.revision_number,
        OLD.issued_work_version,OLD.snapshot_hash,OLD.public_snapshot,
        OLD.expires_at,OLD.issued_by_user_id,OLD.issued_at) THEN
        RAISE EXCEPTION 'quotation revision snapshot is immutable' USING ERRCODE='23514';
    END IF;
    IF NEW.state IS DISTINCT FROM OLD.state
       AND NOT (OLD.state='pending' AND NEW.state IN ('accepted','superseded','cancelled','declined')) THEN
        RAISE EXCEPTION 'quotation revision transition is invalid' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_reorder_policy_semantics(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_reorder_policy_semantics() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF (
        NEW.base_unit_id IS DISTINCT FROM OLD.base_unit_id
        OR NEW.tracking_mode IS DISTINCT FROM OLD.tracking_mode
    ) AND EXISTS (
        SELECT 1 FROM variant_reorder_policies WHERE variant_id = OLD.id
    ) THEN
        RAISE EXCEPTION 'reorder policy semantics cannot change while the policy exists'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'variants_reorder_policy_semantics_lock';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_sales_work_line_snapshots(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_sales_work_line_snapshots() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    parent_status TEXT;
BEGIN
    SELECT status INTO parent_status
    FROM sales_work_items
    WHERE id = COALESCE(NEW.work_item_id, OLD.work_item_id)
    FOR KEY SHARE;
    IF parent_status <> 'draft' THEN
        RAISE EXCEPTION 'sales work lines are immutable after draft'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'sales_work_lines_non_draft_immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;


--
-- Name: protect_stocked_location(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_stocked_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.is_active = FALSE AND OLD.is_active = TRUE THEN
        IF OLD.id = 'loc_transit' THEN
            RAISE EXCEPTION 'in-transit location cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_transit_active';
        END IF;
        IF EXISTS (SELECT 1 FROM stock_cost_events WHERE location_id = OLD.id) THEN
            RAISE EXCEPTION 'location with stock history cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_stocked_active';
        END IF;
        IF EXISTS (SELECT 1 FROM devices WHERE location_id = OLD.id) THEN
            RAISE EXCEPTION 'location holding devices cannot be deactivated'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'inventory_locations_stocked_active';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: provision_inventory_posting_accounts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provision_inventory_posting_accounts() RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
    spec RECORD;
    candidate TEXT;
    suffix INTEGER;
BEGIN
    LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
    FOR spec IN SELECT * FROM (VALUES
        ('6200', 'Inventory loss', 'expense', 'operating_expenses', 'inventory_loss'),
        ('4200', 'Inventory gain', 'revenue', 'income', 'inventory_gain')
    ) AS specs(code, name, nature, report_group, purpose)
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
                spec.purpose, FALSE, FALSE, TRUE, TRUE);
    END LOOP;
END;
$$;


--
-- Name: provision_table_service_accounts(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provision_table_service_accounts() RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
    spec RECORD;
    candidate TEXT;
    suffix INTEGER;
BEGIN
    LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
    FOR spec IN SELECT * FROM (VALUES
        ('2150', 'Tips owed to staff', 'liability', 'current_liabilities', 'tips_payable', TRUE),
        ('4150', 'Service charge income', 'revenue', 'income', 'revenue_service_charge', FALSE),
        ('6150', 'Delivery app commission', 'expense', 'operating_expenses', 'channel_commission', TRUE)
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
$$;


--
-- Name: record_kind_entity_type(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_kind_entity_type(kind text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT CASE kind
        WHEN 'customer' THEN 'party'
        WHEN 'supplier' THEN 'party'
        WHEN 'catalog_item' THEN 'variant'
        WHEN 'catalog_product' THEN 'product'
        WHEN 'catalog_brand' THEN 'brand'
        WHEN 'catalog_category' THEN 'catalog_category'
        WHEN 'catalog_service' THEN 'service'
        WHEN 'device' THEN 'device'
        WHEN 'sale' THEN 'document'
        WHEN 'purchase' THEN 'document'
        WHEN 'quote' THEN 'sales_work_item'
        WHEN 'purchase_order' THEN 'purchase_order'
        ELSE NULL
    END
$$;


--
-- Name: record_stamp_counts(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_stamp_counts(action text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
    SELECT NOT (
        action LIKE '%share_link%'
        OR action LIKE '%reminder%'
        OR action LIKE '%.send%'
        OR action LIKE '%.view%'
        OR action LIKE 'report.%'
        OR action LIKE 'sales_work.reserv%'
        OR action = 'credit_limit.override'
    )
$$;


--
-- Name: refuse_calendar_events_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_calendar_events_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'calendar events are removed, never deleted' USING ERRCODE = '23514';
END;
$$;


--
-- Name: refuse_invalid_choice_ingredient(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_invalid_choice_ingredient() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.ingredient_variant_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM variants
        WHERE id = NEW.ingredient_variant_id
          AND stock_mode = 'counted' AND tracking_mode = 'quantity'
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'an ingredient is a counted item kept by quantity'
            USING ERRCODE = '23514', CONSTRAINT = 'option_choices_ingredient_counted';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: refuse_invalid_recipe_line(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_invalid_recipe_line() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM variants WHERE id = NEW.variant_id AND stock_mode = 'made_to_order' FOR SHARE
    ) THEN
        RAISE EXCEPTION 'only a made-to-order item has a recipe'
            USING ERRCODE = '23514', CONSTRAINT = 'recipe_lines_item_made_to_order';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM variants
        WHERE id = NEW.ingredient_variant_id
          AND stock_mode = 'counted' AND tracking_mode = 'quantity'
        FOR SHARE
    ) THEN
        RAISE EXCEPTION 'an ingredient is a counted item kept by quantity'
            USING ERRCODE = '23514', CONSTRAINT = 'recipe_lines_ingredient_counted';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: refuse_made_to_order_stock(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_made_to_order_stock() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    current_mode TEXT;
BEGIN
    IF NEW.variant_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT stock_mode INTO current_mode
    FROM variants
    WHERE id = NEW.variant_id
    FOR SHARE;
    IF current_mode = 'made_to_order' THEN
        RAISE EXCEPTION 'made-to-order items hold no stock'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_made_to_order_no_stock';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: refuse_made_to_order_with_stock(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_made_to_order_with_stock() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.stock_mode = 'made_to_order'
       AND OLD.stock_mode IS DISTINCT FROM NEW.stock_mode THEN
        IF EXISTS (
            SELECT 1 FROM stock_cost_events
            WHERE variant_id = NEW.id
            GROUP BY location_id
            HAVING SUM(quantity) <> 0 OR SUM(value_amount) <> 0
        ) OR EXISTS (
            SELECT 1 FROM sales_order_reservations
            WHERE variant_id = NEW.id AND status = 'active'
        ) OR EXISTS (
            SELECT 1 FROM variant_lot_settings
            WHERE variant_id = NEW.id AND lot_tracking
        ) THEN
            RAISE EXCEPTION 'an item with stock cannot become made to order'
                USING ERRCODE = '23514', CONSTRAINT = 'variants_made_to_order_without_stock';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: refuse_party_notes_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_party_notes_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
END;
$$;


--
-- Name: refuse_recipe_mode_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_recipe_mode_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF (NEW.stock_mode <> 'counted' OR NEW.tracking_mode <> 'quantity')
       AND (OLD.stock_mode IS DISTINCT FROM NEW.stock_mode
            OR OLD.tracking_mode IS DISTINCT FROM NEW.tracking_mode)
       AND (EXISTS (SELECT 1 FROM recipe_lines WHERE ingredient_variant_id = NEW.id)
            OR EXISTS (
                SELECT 1 FROM option_choices c
                JOIN option_groups g ON g.id = c.group_id
                WHERE c.ingredient_variant_id = NEW.id AND c.is_active AND g.is_active
            ))
    THEN
        RAISE EXCEPTION 'an item used as an ingredient stays counted'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_ingredient_stays_counted';
    END IF;
    IF NEW.stock_mode <> 'made_to_order'
       AND OLD.stock_mode IS DISTINCT FROM NEW.stock_mode
       AND EXISTS (SELECT 1 FROM recipe_lines WHERE variant_id = NEW.id)
    THEN
        RAISE EXCEPTION 'an item with a recipe stays made to order'
            USING ERRCODE = '23514', CONSTRAINT = 'variants_recipe_stays_made_to_order';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: refuse_sales_channel_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_sales_channel_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'a delivery channel is turned off, never deleted' USING ERRCODE = '23514';
END;
$$;


--
-- Name: require_active_current_location(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.require_active_current_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.current_location_id = 'loc_transit' THEN
        RAISE EXCEPTION 'in-transit location cannot be the current shop location'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_not_transit';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM inventory_locations
        WHERE id = NEW.current_location_id AND is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'current location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'shop_settings_current_location_active';
    END IF;
    IF TG_OP = 'UPDATE'
       AND OLD.current_location_id IS DISTINCT FROM NEW.current_location_id THEN
        LOCK TABLE stock_cost_events IN SHARE MODE;
        IF EXISTS (SELECT 1 FROM stock_cost_events) THEN
            RAISE EXCEPTION 'current location cannot change after stock history exists'
                USING ERRCODE = '23514',
                      CONSTRAINT = 'shop_settings_location_change_after_stock_history';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: require_active_stock_location(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.require_active_stock_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    target_is_active BOOLEAN;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(current_schema()), hashtext('location_state'));
    SELECT is_active INTO target_is_active
    FROM inventory_locations
    WHERE id = NEW.location_id
    FOR KEY SHARE;
    IF target_is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'stock location must be active'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'stock_location_active';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: require_subledger_date_context(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.require_subledger_date_context() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE c transaction_date_cursor%ROWTYPE; d documents%ROWTYPE;
BEGIN
    SELECT * INTO STRICT c FROM transaction_date_cursor WHERE singleton FOR UPDATE;
    SELECT * INTO STRICT d FROM documents WHERE id=NEW.document_id;
    IF c.admitted_txid IS DISTINCT FROM txid_current()
       OR d.transaction_date IS DISTINCT FROM c.admitted_date
       OR d.transaction_sequence IS DISTINCT FROM c.admitted_sequence THEN
        RAISE EXCEPTION 'subledger entry requires dated parent context' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: s4_check_credit_total(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.s4_check_credit_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE note_id TEXT; note_amount NUMERIC; line_amount NUMERIC;
BEGIN
    IF TG_TABLE_NAME='sale_credit_notes' THEN note_id:=NEW.id;
    ELSE note_id:=NEW.credit_note_id;
    END IF;
    SELECT amount INTO note_amount FROM sale_credit_notes WHERE id=note_id;
    SELECT COALESCE(SUM(amount),0) INTO line_amount FROM sale_credit_note_lines
        WHERE credit_note_id=note_id;
    IF note_amount IS DISTINCT FROM line_amount THEN
        RAISE EXCEPTION 'credit total must equal recorded line amounts';
    END IF;
    RETURN NULL;
END;
$$;


--
-- Name: s4_guard_credit_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.s4_guard_credit_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'credit history cannot be deleted'; END IF;
    IF TG_TABLE_NAME='sale_credit_notes' THEN
        IF OLD.status<>'draft' OR NEW.status NOT IN ('issued','cancelled')
           OR NEW.version<>OLD.version+1
           OR (to_jsonb(NEW)-ARRAY['status','version','issued_document_id','updated_at'])
              IS DISTINCT FROM
              (to_jsonb(OLD)-ARRAY['status','version','issued_document_id','updated_at']) THEN
            RAISE EXCEPTION 'invalid credit note transition';
        END IF;
    ELSE RAISE EXCEPTION 'credit facts are immutable';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: s4_guard_credit_line_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.s4_guard_credit_line_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE note_status TEXT;
BEGIN
    SELECT status INTO note_status FROM sale_credit_notes WHERE id=NEW.credit_note_id FOR SHARE;
    IF note_status IS DISTINCT FROM 'draft' THEN
        RAISE EXCEPTION 'lines may only be inserted into a draft credit note';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: s4_reject_credit_truncate(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.s4_reject_credit_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'credit history cannot be truncated'; END;
$$;


--
-- Name: seal_document_render_snapshot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seal_document_render_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: serialize_inventory_location_state(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.serialize_inventory_location_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(current_schema()), hashtext('location_state'));
    RETURN NULL;
END;
$$;


--
-- Name: stamp_record_from_audit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_record_from_audit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    target_type TEXT := NEW.entity_type;
    target_id TEXT := NEW.entity_id;
BEGIN
    IF NEW.entity_type = 'custom_property' THEN
        -- A property value edit counts as editing the record it is on.
        IF NEW.action <> 'custom_property.set_value' THEN
            RETURN NULL;
        END IF;
        target_type := record_kind_entity_type(NEW.payload ->> 'record_kind');
        target_id := NEW.payload ->> 'record_id';
    END IF;
    IF target_type IS NULL OR target_id IS NULL
       OR target_type NOT IN (
           'party', 'product', 'variant', 'service', 'brand', 'catalog_category',
           'device', 'document', 'sales_work_item', 'purchase_order'
       )
       OR NOT record_stamp_counts(NEW.action) THEN
        RETURN NULL;
    END IF;
    INSERT INTO record_stamps AS stamp (
        entity_type, entity_id, created_at, created_by_user_id, edited_at, edited_by_user_id
    ) VALUES (
        target_type, target_id, NEW.occurred_at, NEW.actor_user_id,
        NEW.occurred_at, NEW.actor_user_id
    )
    ON CONFLICT (entity_type, entity_id) DO UPDATE
    SET edited_at = GREATEST(stamp.edited_at, EXCLUDED.edited_at),
        edited_by_user_id = CASE
            WHEN EXCLUDED.edited_at >= stamp.edited_at THEN EXCLUDED.edited_by_user_id
            ELSE stamp.edited_by_user_id
        END;
    RETURN NULL;
END;
$$;


--
-- Name: business_allowances; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.business_allowances (
    business_id text NOT NULL,
    limit_key text NOT NULL,
    extra integer NOT NULL,
    ends_at timestamp with time zone,
    created_by_operator_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT business_allowances_extra_valid CHECK (((extra >= 1) AND (extra <= 100000))),
    CONSTRAINT business_allowances_limit_valid CHECK ((limit_key = ANY (ARRAY['members'::text, 'owners'::text, 'accountants'::text, 'cashiers'::text, 'locations'::text, 'products'::text, 'document_emails'::text])))
);


--
-- Name: business_plans; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.business_plans (
    business_id text NOT NULL,
    plan_id text NOT NULL,
    trial_ends_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: businesses; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.businesses (
    business_id text NOT NULL,
    schema_name text NOT NULL,
    display_name text NOT NULL,
    status text DEFAULT 'provisioning'::text NOT NULL,
    provision_attempts integer DEFAULT 0 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ready_at timestamp with time zone,
    access_status text DEFAULT 'approved'::text NOT NULL,
    access_code_hash text,
    access_link_hash text,
    access_failures integer DEFAULT 0 NOT NULL,
    access_locked_until timestamp with time zone,
    access_requested_at timestamp with time zone,
    access_approved_at timestamp with time zone,
    access_approved_via text,
    access_declined_at timestamp with time zone,
    access_decline_reason text,
    access_rerequest_count integer DEFAULT 0 NOT NULL,
    access_info_requested_at timestamp with time zone,
    suspended_at timestamp with time zone,
    suspended_reason text,
    closed_at timestamp with time zone,
    internal boolean DEFAULT false NOT NULL,
    setup_nudged_at timestamp with time zone,
    CONSTRAINT businesses_access_approval_shape CHECK (((access_status = 'approved'::text) OR ((access_approved_at IS NULL) AND (access_approved_via IS NULL)))),
    CONSTRAINT businesses_access_approved_via_check CHECK (((access_approved_via IS NULL) OR (access_approved_via = ANY (ARRAY['code'::text, 'link'::text, 'command'::text, 'console'::text, 'automatic'::text])))),
    CONSTRAINT businesses_access_code_hash_check CHECK (((access_code_hash IS NULL) OR (char_length(access_code_hash) = 64))),
    CONSTRAINT businesses_access_decline_reason_valid CHECK (((access_decline_reason IS NULL) OR ((char_length(access_decline_reason) >= 1) AND (char_length(access_decline_reason) <= 500)))),
    CONSTRAINT businesses_access_decline_shape CHECK (((access_status <> 'declined'::text) OR ((access_declined_at IS NOT NULL) AND (access_decline_reason IS NOT NULL)))),
    CONSTRAINT businesses_access_decline_together CHECK (((access_declined_at IS NULL) = (access_decline_reason IS NULL))),
    CONSTRAINT businesses_access_failures_check CHECK (((access_failures >= 0) AND (access_failures <= 1000))),
    CONSTRAINT businesses_access_link_hash_check CHECK (((access_link_hash IS NULL) OR (char_length(access_link_hash) = 64))),
    CONSTRAINT businesses_access_rerequest_count_valid CHECK (((access_rerequest_count >= 0) AND (access_rerequest_count <= 1))),
    CONSTRAINT businesses_access_secrets_only_pending CHECK (((access_status = 'pending'::text) OR ((access_code_hash IS NULL) AND (access_link_hash IS NULL)))),
    CONSTRAINT businesses_access_secrets_together CHECK (((access_code_hash IS NULL) = (access_link_hash IS NULL))),
    CONSTRAINT businesses_access_status_check CHECK ((access_status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text]))),
    CONSTRAINT businesses_closed_is_suspended CHECK (((closed_at IS NULL) OR (suspended_at IS NOT NULL))),
    CONSTRAINT businesses_display_name_check CHECK (((display_name = btrim(display_name)) AND ((char_length(display_name) >= 1) AND (char_length(display_name) <= 200)))),
    CONSTRAINT businesses_schema_name_check CHECK ((schema_name ~ '^biz_[0-9a-f]{32}$'::text)),
    CONSTRAINT businesses_status_check CHECK ((status = ANY (ARRAY['provisioning'::text, 'ready'::text, 'suspended'::text, 'failed'::text]))),
    CONSTRAINT businesses_suspended_reason_valid CHECK (((suspended_reason IS NULL) OR ((char_length(suspended_reason) >= 1) AND (char_length(suspended_reason) <= 500)))),
    CONSTRAINT businesses_suspension_together CHECK (((suspended_at IS NULL) = (suspended_reason IS NULL)))
);


--
-- Name: console_announcement_dismissals; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_announcement_dismissals (
    announcement_id text NOT NULL,
    identity_id text NOT NULL,
    dismissed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: console_announcements; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_announcements (
    announcement_id text NOT NULL,
    kind text NOT NULL,
    audience text NOT NULL,
    business_ids text[] DEFAULT '{}'::text[] NOT NULL,
    country_code text,
    title_en text NOT NULL,
    body_en text DEFAULT ''::text NOT NULL,
    title_ar text DEFAULT ''::text NOT NULL,
    body_ar text DEFAULT ''::text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    dismissible boolean DEFAULT true NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    ended_by text,
    CONSTRAINT console_announcements_audience_shape CHECK ((((audience = 'shops'::text) = (cardinality(business_ids) > 0)) AND ((audience = 'country'::text) = (country_code IS NOT NULL)))),
    CONSTRAINT console_announcements_audience_valid CHECK ((audience = ANY (ARRAY['all'::text, 'shops'::text, 'country'::text]))),
    CONSTRAINT console_announcements_body_ar_valid CHECK ((char_length(body_ar) <= 1000)),
    CONSTRAINT console_announcements_body_en_valid CHECK ((char_length(body_en) <= 1000)),
    CONSTRAINT console_announcements_country_valid CHECK (((country_code IS NULL) OR (country_code ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT console_announcements_ended_shape CHECK (((ended_at IS NULL) = (ended_by IS NULL))),
    CONSTRAINT console_announcements_kind_valid CHECK ((kind = ANY (ARRAY['news'::text, 'maintenance'::text, 'problem'::text]))),
    CONSTRAINT console_announcements_shops_valid CHECK ((cardinality(business_ids) <= 500)),
    CONSTRAINT console_announcements_title_ar_valid CHECK (((char_length(title_ar) <= 120) AND (title_ar !~ '[[:cntrl:]]'::text))),
    CONSTRAINT console_announcements_title_en_valid CHECK ((((char_length(title_en) >= 1) AND (char_length(title_en) <= 120)) AND (title_en !~ '[[:cntrl:]]'::text))),
    CONSTRAINT console_announcements_window_valid CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))
);


--
-- Name: console_audit; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_audit (
    audit_id text NOT NULL,
    actor_kind text NOT NULL,
    actor_id text,
    action text NOT NULL,
    target_kind text,
    target_id text,
    business_id text,
    reason text,
    before jsonb,
    after jsonb,
    response jsonb,
    session_id text,
    device_name text,
    client_ip inet,
    idempotency_key text,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT console_audit_action_valid CHECK ((action ~ '^[a-z][a-z_.]{1,63}$'::text)),
    CONSTRAINT console_audit_actor_id_valid CHECK (((actor_id IS NULL) OR ((char_length(actor_id) >= 1) AND (char_length(actor_id) <= 64)))),
    CONSTRAINT console_audit_actor_kind_valid CHECK ((actor_kind = ANY (ARRAY['operator'::text, 'command'::text, 'system'::text]))),
    CONSTRAINT console_audit_device_valid CHECK (((device_name IS NULL) OR ((char_length(device_name) >= 1) AND (char_length(device_name) <= 512)))),
    CONSTRAINT console_audit_idempotency_valid CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 128)))),
    CONSTRAINT console_audit_operator_has_id CHECK (((actor_kind <> 'operator'::text) OR (actor_id IS NOT NULL))),
    CONSTRAINT console_audit_reason_valid CHECK (((reason IS NULL) OR ((char_length(reason) >= 1) AND (char_length(reason) <= 500)))),
    CONSTRAINT console_audit_target_id_valid CHECK (((target_id IS NULL) OR ((char_length(target_id) >= 1) AND (char_length(target_id) <= 64)))),
    CONSTRAINT console_audit_target_kind_valid CHECK (((target_kind IS NULL) OR (target_kind ~ '^[a-z][a-z_]{1,31}$'::text)))
);


--
-- Name: console_daily_totals; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_daily_totals (
    day date NOT NULL,
    metric text NOT NULL,
    value bigint NOT NULL,
    collected_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT console_daily_totals_metric_valid CHECK ((metric = ANY (ARRAY['signups'::text, 'active_shops'::text, 'active_people'::text]))),
    CONSTRAINT console_daily_totals_value_valid CHECK ((value >= 0))
);


--
-- Name: console_notices; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_notices (
    operator_id text NOT NULL,
    kind text NOT NULL,
    subject text NOT NULL,
    sent_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT console_notices_kind_valid CHECK ((kind = ANY (ARRAY['new_shop'::text, 'long_wait'::text, 'failed_email'::text, 'daily_summary'::text]))),
    CONSTRAINT console_notices_subject_valid CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 128)))
);


--
-- Name: console_operator_photos; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_operator_photos (
    operator_id text NOT NULL,
    bytes bytea NOT NULL,
    mime text NOT NULL,
    sha256 text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT console_operator_photos_mime_valid CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/webp'::text, 'image/jpeg'::text]))),
    CONSTRAINT console_operator_photos_sha256_valid CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT console_operator_photos_size_valid CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 131072)))
);


--
-- Name: console_operator_two_factor; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_operator_two_factor (
    operator_id text NOT NULL,
    sealed_secret text NOT NULL,
    enabled_at timestamp with time zone,
    last_step bigint,
    recovery_hashes text[] DEFAULT '{}'::text[] NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    pending_sealed_secret text,
    pending_created_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT console_two_factor_failed_valid CHECK (((failed_attempts >= 0) AND (failed_attempts <= 5))),
    CONSTRAINT console_two_factor_pending_shape CHECK (((pending_sealed_secret IS NULL) = (pending_created_at IS NULL))),
    CONSTRAINT console_two_factor_pending_valid CHECK (((pending_sealed_secret IS NULL) OR ((char_length(pending_sealed_secret) >= 40) AND (char_length(pending_sealed_secret) <= 200)))),
    CONSTRAINT console_two_factor_recovery_valid CHECK ((cardinality(recovery_hashes) <= 10)),
    CONSTRAINT console_two_factor_secret_valid CHECK (((char_length(sealed_secret) >= 40) AND (char_length(sealed_secret) <= 200)))
);


--
-- Name: console_operators; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_operators (
    operator_id text NOT NULL,
    email_normalized text NOT NULL,
    display_name text NOT NULL,
    role text DEFAULT 'super_admin'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    password_hash text,
    password_set_at timestamp with time zone,
    credential_version integer DEFAULT 1 NOT NULL,
    locale text DEFAULT 'en'::text NOT NULL,
    time_zone text NOT NULL,
    theme text DEFAULT 'system'::text NOT NULL,
    setup_mail_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    disabled_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    notify_new_shop boolean DEFAULT true NOT NULL,
    notify_long_wait boolean DEFAULT true NOT NULL,
    notify_failed_email boolean DEFAULT true NOT NULL,
    notify_daily_summary boolean DEFAULT false NOT NULL,
    CONSTRAINT console_operators_active_has_password CHECK (((status <> 'active'::text) OR (password_hash IS NOT NULL))),
    CONSTRAINT console_operators_created_by_valid CHECK (((char_length(created_by) >= 1) AND (char_length(created_by) <= 64))),
    CONSTRAINT console_operators_disabled_shape CHECK (((status = 'disabled'::text) = (disabled_at IS NOT NULL))),
    CONSTRAINT console_operators_email_valid CHECK ((((char_length(email_normalized) >= 3) AND (char_length(email_normalized) <= 254)) AND (email_normalized !~ '[[:cntrl:][:space:]]'::text) AND (POSITION(('@'::text) IN (email_normalized)) > 1))),
    CONSTRAINT console_operators_locale_valid CHECK ((locale = ANY (ARRAY['en'::text, 'ar'::text]))),
    CONSTRAINT console_operators_name_valid CHECK ((((char_length(display_name) >= 1) AND (char_length(display_name) <= 120)) AND (display_name = btrim(display_name)) AND (display_name !~ '[[:cntrl:]]'::text))),
    CONSTRAINT console_operators_password_shape CHECK (((password_hash IS NULL) = (password_set_at IS NULL))),
    CONSTRAINT console_operators_role_valid CHECK ((role = ANY (ARRAY['super_admin'::text, 'support'::text, 'viewer'::text]))),
    CONSTRAINT console_operators_status_valid CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'disabled'::text]))),
    CONSTRAINT console_operators_theme_valid CHECK ((theme = ANY (ARRAY['system'::text, 'light'::text, 'dark'::text]))),
    CONSTRAINT console_operators_version_valid CHECK ((credential_version >= 1)),
    CONSTRAINT console_operators_zone_valid CHECK ((((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)) AND (time_zone !~ '[[:cntrl:][:space:]]'::text)))
);


--
-- Name: console_plans; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_plans (
    plan_id text NOT NULL,
    name text NOT NULL,
    max_members integer,
    max_owners integer,
    max_accountants integer,
    max_cashiers integer,
    max_locations integer,
    max_products integer,
    max_document_emails_per_day integer,
    features text[] DEFAULT '{}'::text[] NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT console_plans_accountants_valid CHECK (((max_accountants IS NULL) OR (max_accountants >= 0))),
    CONSTRAINT console_plans_cashiers_valid CHECK (((max_cashiers IS NULL) OR (max_cashiers >= 0))),
    CONSTRAINT console_plans_document_emails_valid CHECK (((max_document_emails_per_day IS NULL) OR (max_document_emails_per_day >= 0))),
    CONSTRAINT console_plans_features_valid CHECK ((features <@ ARRAY['document_email'::text])),
    CONSTRAINT console_plans_locations_valid CHECK (((max_locations IS NULL) OR (max_locations >= 1))),
    CONSTRAINT console_plans_members_valid CHECK (((max_members IS NULL) OR (max_members >= 1))),
    CONSTRAINT console_plans_name_valid CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT console_plans_owners_valid CHECK (((max_owners IS NULL) OR (max_owners >= 1))),
    CONSTRAINT console_plans_products_valid CHECK (((max_products IS NULL) OR (max_products >= 0)))
);


--
-- Name: console_sessions; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_sessions (
    session_id text NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    operator_id text NOT NULL,
    credential_version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    stepped_up_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_reason text,
    device_name text,
    client_ip inet,
    CONSTRAINT console_sessions_csrf_valid CHECK (((char_length(csrf_token) >= 32) AND (char_length(csrf_token) <= 128))),
    CONSTRAINT console_sessions_device_valid CHECK (((device_name IS NULL) OR (((char_length(device_name) >= 1) AND (char_length(device_name) <= 512)) AND (device_name !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT console_sessions_reason_valid CHECK (((revoked_reason IS NULL) OR (revoked_reason = ANY (ARRAY['signed_out'::text, 'signed_out_by_operator'::text, 'credential_changed'::text, 'disabled'::text, 'idle'::text])))),
    CONSTRAINT console_sessions_revoked_shape CHECK (((revoked_at IS NULL) = (revoked_reason IS NULL))),
    CONSTRAINT console_sessions_token_valid CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: console_settings; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_settings (
    singleton boolean DEFAULT true NOT NULL,
    signup_open boolean DEFAULT true NOT NULL,
    google_signup_open boolean DEFAULT true NOT NULL,
    approval_required boolean DEFAULT true NOT NULL,
    allowed_countries text[],
    blocked_email_domains text[] DEFAULT '{}'::text[] NOT NULL,
    maintenance_starts_at timestamp with time zone,
    maintenance_ends_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text,
    CONSTRAINT console_settings_countries_valid CHECK (((allowed_countries IS NULL) OR (((cardinality(allowed_countries) >= 1) AND (cardinality(allowed_countries) <= 250)) AND (array_to_string(allowed_countries, ','::text) ~ '^[A-Z]{2}(,[A-Z]{2})*$'::text)))),
    CONSTRAINT console_settings_domains_valid CHECK (((cardinality(blocked_email_domains) <= 500) AND (array_to_string(blocked_email_domains, ','::text) !~ '[[:cntrl:][:space:][:upper:]]'::text))),
    CONSTRAINT console_settings_maintenance_shape CHECK ((((maintenance_starts_at IS NULL) = (maintenance_ends_at IS NULL)) AND ((maintenance_ends_at IS NULL) OR (maintenance_ends_at > maintenance_starts_at)))),
    CONSTRAINT console_settings_one_row CHECK (singleton),
    CONSTRAINT console_settings_version_valid CHECK ((version >= 1))
);


--
-- Name: console_setup_links; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_setup_links (
    link_id text NOT NULL,
    operator_id text NOT NULL,
    purpose text NOT NULL,
    token_hash text NOT NULL,
    new_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    replaced_at timestamp with time zone,
    CONSTRAINT console_setup_links_email_shape CHECK (((purpose = 'email_change'::text) = (new_email IS NOT NULL))),
    CONSTRAINT console_setup_links_email_valid CHECK (((new_email IS NULL) OR (((char_length(new_email) >= 3) AND (char_length(new_email) <= 254)) AND (new_email !~ '[[:cntrl:][:space:]]'::text)))),
    CONSTRAINT console_setup_links_purpose_valid CHECK ((purpose = ANY (ARRAY['setup'::text, 'reset'::text, 'email_change'::text]))),
    CONSTRAINT console_setup_links_token_valid CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: console_shop_notes; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.console_shop_notes (
    note_id text NOT NULL,
    business_id text NOT NULL,
    author_operator_id text NOT NULL,
    body text NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT console_shop_notes_body_valid CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000)))
);


--
-- Name: control_schema_migrations; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.control_schema_migrations (
    version bigint NOT NULL,
    description text NOT NULL,
    installed_on timestamp with time zone DEFAULT now() NOT NULL,
    success boolean NOT NULL,
    checksum bytea NOT NULL,
    execution_time bigint NOT NULL
);


--
-- Name: email_outbox; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.email_outbox (
    id text NOT NULL,
    recipient text NOT NULL,
    dedupe_key text NOT NULL,
    purpose text NOT NULL,
    priority smallint DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    envelope text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    not_before timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    leased_until timestamp with time zone,
    leased_by text,
    claim_version integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    sent_at timestamp with time zone,
    business_id text,
    CONSTRAINT email_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'leased'::text, 'sent'::text, 'expired'::text, 'dead'::text])))
);


--
-- Name: email_quota; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.email_quota (
    service text NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL,
    sent_count integer DEFAULT 0 NOT NULL,
    last_send_at timestamp with time zone
);


--
-- Name: email_send_events; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.email_send_events (
    service text NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    CONSTRAINT email_send_events_service_check CHECK ((service <> ''::text))
);


--
-- Name: identities; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.identities (
    identity_id text NOT NULL,
    email_normalized text NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    password_hash text DEFAULT ''::text NOT NULL,
    email_verified_at timestamp with time zone,
    password_set_at timestamp with time zone,
    credential_version integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT identities_credential_version_check CHECK ((credential_version >= 1)),
    CONSTRAINT identities_email_normalized_check CHECK ((email_normalized = lower(email_normalized))),
    CONSTRAINT identities_email_normalized_check1 CHECK (((char_length(email_normalized) >= 3) AND (char_length(email_normalized) <= 320)))
);


--
-- Name: identity_links; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.identity_links (
    provider text NOT NULL,
    subject text NOT NULL,
    identity_id text NOT NULL,
    email_at_link text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT identity_links_email_at_link_check CHECK ((email_at_link = lower(email_at_link))),
    CONSTRAINT identity_links_provider_check CHECK ((provider = 'google'::text)),
    CONSTRAINT identity_links_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 255)))
);


--
-- Name: identity_two_factor; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.identity_two_factor (
    identity_id text NOT NULL,
    secret text NOT NULL,
    enabled_at timestamp with time zone,
    last_step bigint,
    recovery_hashes text[] DEFAULT '{}'::text[] NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT identity_two_factor_failed_valid CHECK (((failed_attempts >= 0) AND (failed_attempts <= 5))),
    CONSTRAINT identity_two_factor_recovery_valid CHECK ((cardinality(recovery_hashes) <= 10)),
    CONSTRAINT identity_two_factor_secret_valid CHECK ((secret ~ '^[A-Z2-7]{32}$'::text))
);


--
-- Name: invitations; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.invitations (
    invitation_id text NOT NULL,
    business_id text NOT NULL,
    recipient_identity_id text NOT NULL,
    email_normalized text NOT NULL,
    canonical_role text NOT NULL,
    issued_by_identity_id text NOT NULL,
    issued_by_membership_version integer NOT NULL,
    recipient_credential_version integer NOT NULL,
    token_hash text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT invitations_canonical_role_check CHECK ((canonical_role = ANY (ARRAY['admin'::text, 'accountant'::text, 'cashier'::text]))),
    CONSTRAINT invitations_email_normalized_check CHECK ((email_normalized = lower(btrim(email_normalized)))),
    CONSTRAINT invitations_issued_by_membership_version_check CHECK ((issued_by_membership_version >= 1)),
    CONSTRAINT invitations_recipient_credential_version_check CHECK ((recipient_credential_version >= 1)),
    CONSTRAINT invitations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'revoked'::text, 'accepted'::text]))),
    CONSTRAINT invitations_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invitations_version_check CHECK ((version >= 1))
);


--
-- Name: legacy_business; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.legacy_business (
    business_id text NOT NULL,
    schema_name text DEFAULT 'public'::text NOT NULL,
    registered_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT legacy_business_schema_name_check CHECK ((schema_name = 'public'::text))
);


--
-- Name: lifecycle_caps; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.lifecycle_caps (
    cap_id text NOT NULL,
    token_hash text NOT NULL,
    purpose text NOT NULL,
    email_normalized text NOT NULL,
    identity_id text NOT NULL,
    intent_id text,
    business_id text DEFAULT ''::text NOT NULL,
    credential_version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT lifecycle_caps_credential_version_check CHECK ((credential_version >= 1)),
    CONSTRAINT lifecycle_caps_purpose_check CHECK ((purpose = ANY (ARRAY['setup'::text, 'reset'::text, 'invite'::text, 'email_change'::text])))
);


--
-- Name: login_throttle; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.login_throttle (
    throttle_key text NOT NULL,
    failure_count integer NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    blocked_until timestamp with time zone
);


--
-- Name: membership_commands; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.membership_commands (
    business_id text NOT NULL,
    identity_id text NOT NULL,
    operation text NOT NULL,
    request_key text NOT NULL,
    request_hash text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT membership_commands_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT membership_commands_request_key_check CHECK (((char_length(request_key) >= 1) AND (char_length(request_key) <= 80)))
);


--
-- Name: memberships; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.memberships (
    business_id text NOT NULL,
    identity_id text NOT NULL,
    canonical_role text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    membership_version integer DEFAULT 1 NOT NULL,
    actor_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT memberships_canonical_role_check CHECK ((canonical_role = ANY (ARRAY['admin'::text, 'accountant'::text, 'cashier'::text]))),
    CONSTRAINT memberships_membership_version_check CHECK ((membership_version >= 1)),
    CONSTRAINT memberships_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text, 'revoked'::text])))
);


--
-- Name: oidc_flows; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.oidc_flows (
    flow_id text NOT NULL,
    state_hash text NOT NULL,
    binding_hash text NOT NULL,
    provider text NOT NULL,
    purpose text NOT NULL,
    nonce text NOT NULL,
    business_name text,
    invitation_token_hash text,
    session_id text,
    identity_id text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    verified_at timestamp with time zone,
    subject text,
    used_at timestamp with time zone,
    CONSTRAINT oidc_flows_binding_hash_check CHECK ((binding_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT oidc_flows_business_name_check CHECK (((business_name IS NULL) OR ((char_length(business_name) >= 1) AND (char_length(business_name) <= 200)))),
    CONSTRAINT oidc_flows_check CHECK (((purpose <> 'sign_up'::text) OR (business_name IS NOT NULL))),
    CONSTRAINT oidc_flows_check1 CHECK (((purpose <> 'invite'::text) OR (invitation_token_hash IS NOT NULL))),
    CONSTRAINT oidc_flows_check2 CHECK (((purpose <> ALL (ARRAY['link'::text, 'confirm'::text])) OR ((session_id IS NOT NULL) AND (identity_id IS NOT NULL)))),
    CONSTRAINT oidc_flows_check3 CHECK (((verified_at IS NULL) OR ((consumed_at IS NOT NULL) AND (subject IS NOT NULL)))),
    CONSTRAINT oidc_flows_check4 CHECK (((used_at IS NULL) OR (verified_at IS NOT NULL))),
    CONSTRAINT oidc_flows_invitation_token_hash_check CHECK (((invitation_token_hash IS NULL) OR (invitation_token_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT oidc_flows_nonce_check CHECK (((char_length(nonce) >= 16) AND (char_length(nonce) <= 128))),
    CONSTRAINT oidc_flows_provider_check CHECK ((provider = 'google'::text)),
    CONSTRAINT oidc_flows_purpose_check CHECK ((purpose = ANY (ARRAY['sign_in'::text, 'sign_up'::text, 'invite'::text, 'link'::text, 'confirm'::text]))),
    CONSTRAINT oidc_flows_state_hash_check CHECK ((state_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: product_lookup_answers; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.product_lookup_answers (
    code_kind text NOT NULL,
    code text NOT NULL,
    source text NOT NULL,
    facts jsonb,
    format smallint NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT product_lookup_answers_code_kind_valid CHECK ((code_kind = ANY (ARRAY['barcode'::text, 'tac'::text]))),
    CONSTRAINT product_lookup_answers_code_valid CHECK ((code ~ '^[0-9]{8,14}$'::text)),
    CONSTRAINT product_lookup_answers_expiry_valid CHECK ((expires_at > fetched_at)),
    CONSTRAINT product_lookup_answers_facts_valid CHECK (((facts IS NULL) OR (jsonb_typeof(facts) = 'object'::text))),
    CONSTRAINT product_lookup_answers_format_valid CHECK ((format > 0)),
    CONSTRAINT product_lookup_answers_source_valid CHECK ((source ~ '^[a-z0-9_]{1,40}$'::text))
);


--
-- Name: provisions; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.provisions (
    business_id text NOT NULL,
    state text DEFAULT 'provisioning'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_owner text DEFAULT ''::text NOT NULL,
    lease_until timestamp with time zone DEFAULT now() NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT provisions_state_check CHECK ((state = ANY (ARRAY['provisioning'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: request_cooldowns; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.request_cooldowns (
    cooldown_key text NOT NULL,
    not_before timestamp with time zone NOT NULL
);


--
-- Name: sessions; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.sessions (
    session_id text NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    identity_id text NOT NULL,
    business_id text NOT NULL,
    actor_user_id text NOT NULL,
    credential_version integer NOT NULL,
    membership_version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    user_agent text,
    CONSTRAINT sessions_user_agent_valid CHECK (((user_agent IS NULL) OR (((char_length(user_agent) >= 1) AND (char_length(user_agent) <= 512)) AND (user_agent !~ '[[:cntrl:]]'::text))))
);


--
-- Name: shop_exports; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.shop_exports (
    export_id text NOT NULL,
    business_id text NOT NULL,
    identity_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    tables_count integer NOT NULL,
    rows_count bigint NOT NULL,
    size_bytes bigint NOT NULL,
    CONSTRAINT shop_exports_rows_valid CHECK ((rows_count >= 0)),
    CONSTRAINT shop_exports_size_valid CHECK ((size_bytes >= 0)),
    CONSTRAINT shop_exports_tables_valid CHECK ((tables_count >= 0))
);


--
-- Name: signup_intents; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.signup_intents (
    intent_id text NOT NULL,
    email_normalized text NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    business_name text NOT NULL,
    business_id text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    approved_at timestamp with time zone,
    ready_at timestamp with time zone,
    CONSTRAINT signup_intents_business_name_check CHECK (((char_length(business_name) >= 1) AND (char_length(business_name) <= 200))),
    CONSTRAINT signup_intents_business_name_check1 CHECK ((business_name = btrim(business_name))),
    CONSTRAINT signup_intents_email_normalized_check CHECK ((email_normalized = lower(email_normalized))),
    CONSTRAINT signup_intents_email_normalized_check1 CHECK (((char_length(email_normalized) >= 3) AND (char_length(email_normalized) <= 320))),
    CONSTRAINT signup_intents_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'ready'::text, 'expired'::text])))
);


--
-- Name: support_requests; Type: TABLE; Schema: kawave_control; Owner: -
--

CREATE TABLE kawave_control.support_requests (
    request_id text NOT NULL,
    business_id text NOT NULL,
    identity_id text NOT NULL,
    topic text NOT NULL,
    message text NOT NULL,
    page text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    done_at timestamp with time zone,
    done_by text,
    CONSTRAINT support_requests_done_shape CHECK (((done_at IS NULL) = (done_by IS NULL))),
    CONSTRAINT support_requests_message_valid CHECK (((char_length(message) >= 1) AND (char_length(message) <= 2000))),
    CONSTRAINT support_requests_page_valid CHECK (((char_length(page) <= 200) AND (page !~ '[[:cntrl:]]'::text))),
    CONSTRAINT support_requests_topic_valid CHECK ((topic = ANY (ARRAY['question'::text, 'problem'::text, 'account'::text, 'idea'::text])))
);


--
-- Name: _sqlx_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public._sqlx_migrations (
    version bigint NOT NULL,
    description text NOT NULL,
    installed_on timestamp with time zone DEFAULT now() NOT NULL,
    success boolean NOT NULL,
    checksum bytea NOT NULL,
    execution_time bigint NOT NULL
);


--
-- Name: accounting_periods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.accounting_periods (
    id text NOT NULL,
    name text NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    status text NOT NULL,
    closed_at timestamp with time zone,
    closed_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT accounting_periods_check CHECK ((starts_on <= ends_on)),
    CONSTRAINT accounting_periods_check1 CHECK ((((status = 'open'::text) AND (closed_at IS NULL) AND (closed_by_user_id IS NULL)) OR ((status = 'closed'::text) AND (closed_at IS NOT NULL)))),
    CONSTRAINT accounting_periods_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);


--
-- Name: accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.accounts (
    id text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    nature text NOT NULL,
    report_group text NOT NULL,
    account_purpose text NOT NULL,
    is_control boolean DEFAULT false NOT NULL,
    manual_posting_allowed boolean DEFAULT true NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT accounts_nature_check CHECK ((nature = ANY (ARRAY['asset'::text, 'liability'::text, 'equity'::text, 'revenue'::text, 'expense'::text])))
);


--
-- Name: allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.allocations (
    id text NOT NULL,
    source_entry_id text NOT NULL,
    target_entry_id text NOT NULL,
    amount numeric(20,2) NOT NULL,
    document_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    CONSTRAINT allocations_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT allocations_check CHECK ((source_entry_id <> target_entry_id)),
    CONSTRAINT allocations_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_events (
    id text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_user_id text,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    actor_snapshot jsonb DEFAULT '{"provenance": "legacy_unknown"}'::jsonb NOT NULL
);


--
-- Name: brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brands (
    id text NOT NULL,
    name text NOT NULL,
    logo bytea,
    logo_mime text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT brands_check CHECK (((logo IS NULL) = (logo_mime IS NULL))),
    CONSTRAINT brands_logo_mime_check CHECK ((logo_mime = ANY (ARRAY['image/png'::text, 'image/webp'::text, 'image/jpeg'::text, 'image/svg+xml'::text]))),
    CONSTRAINT brands_name_check CHECK ((btrim(name) <> ''::text))
);


--
-- Name: built_in_property_labels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.built_in_property_labels (
    record_kind text NOT NULL,
    field text NOT NULL,
    label text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text,
    CONSTRAINT built_in_property_labels_field_check CHECK ((field ~ '^[A-Za-z][A-Za-z0-9_-]{0,59}$'::text)),
    CONSTRAINT built_in_property_labels_label_check CHECK ((((char_length(label) >= 1) AND (char_length(label) <= 60)) AND (label = btrim(label)))),
    CONSTRAINT built_in_property_labels_record_kind_check CHECK ((record_kind = ANY (ARRAY['customer'::text, 'supplier'::text, 'catalog_item'::text, 'catalog_product'::text, 'catalog_brand'::text, 'catalog_category'::text, 'catalog_service'::text, 'device'::text, 'sale'::text, 'purchase'::text, 'quote'::text, 'purchase_order'::text])))
);


--
-- Name: business_logo_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_logo_assets (
    id text NOT NULL,
    mime text NOT NULL,
    bytes bytea NOT NULL,
    sha256 text NOT NULL,
    width integer,
    height integer,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT business_logo_assets_height_check CHECK (((height IS NULL) OR ((height >= 1) AND (height <= 65535)))),
    CONSTRAINT business_logo_assets_mime_valid CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text]))),
    CONSTRAINT business_logo_assets_sha256_valid CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT business_logo_assets_size_valid CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 262144))),
    CONSTRAINT business_logo_assets_width_check CHECK (((width IS NULL) OR ((width >= 1) AND (width <= 65535))))
);


--
-- Name: calendar_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_events (
    id text NOT NULL,
    title text NOT NULL,
    description text,
    location text,
    meeting_url text,
    color text,
    calendar_id text,
    busy boolean,
    all_day boolean NOT NULL,
    start_value text NOT NULL,
    end_value text NOT NULL,
    range_start timestamp with time zone NOT NULL,
    range_end timestamp with time zone NOT NULL,
    time_zone text,
    rrule text,
    recurrence_until timestamp with time zone,
    exdates text[],
    recurrence_id text,
    reminders jsonb,
    attendees jsonb,
    organizer text,
    resource_user_id text,
    version integer DEFAULT 1 NOT NULL,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_by_user_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    removed_by_user_id text,
    removed_at timestamp with time zone,
    idempotency_key text,
    request_hash text,
    CONSTRAINT calendar_events_attendees_valid CHECK (((attendees IS NULL) OR ((jsonb_typeof(attendees) = 'array'::text) AND (jsonb_array_length(attendees) <= 50)))),
    CONSTRAINT calendar_events_calendar_id_length CHECK (((calendar_id IS NULL) OR ((char_length(calendar_id) >= 1) AND (char_length(calendar_id) <= 64)))),
    CONSTRAINT calendar_events_color_valid CHECK (((color IS NULL) OR (color = ANY (ARRAY['blue'::text, 'violet'::text, 'emerald'::text, 'amber'::text, 'rose'::text])))),
    CONSTRAINT calendar_events_description_length CHECK (((description IS NULL) OR (char_length(description) <= 4000))),
    CONSTRAINT calendar_events_exdates_valid CHECK (((exdates IS NULL) OR ((cardinality(exdates) <= 500) AND (array_position(exdates, NULL::text) IS NULL)))),
    CONSTRAINT calendar_events_id_shape CHECK ((id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$'::text)),
    CONSTRAINT calendar_events_idempotency_facts CHECK (((idempotency_key IS NULL) = (request_hash IS NULL))),
    CONSTRAINT calendar_events_idempotency_key_length CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT calendar_events_instant_shape CHECK (
CASE
    WHEN all_day THEN ((start_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text) AND (end_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text))
    ELSE ((start_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$'::text) AND (end_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$'::text))
END),
    CONSTRAINT calendar_events_location_length CHECK (((location IS NULL) OR (char_length(location) <= 300))),
    CONSTRAINT calendar_events_meeting_url_valid CHECK (((meeting_url IS NULL) OR ((char_length(meeting_url) <= 2000) AND (meeting_url ~ '^https://[^[:space:]]+$'::text)))),
    CONSTRAINT calendar_events_organizer_valid CHECK (((organizer IS NULL) OR ((char_length(organizer) <= 254) AND (strpos(organizer, '@'::text) > 1)))),
    CONSTRAINT calendar_events_range_valid CHECK (((range_end > range_start) AND ((range_end - range_start) <= '367 days'::interval))),
    CONSTRAINT calendar_events_recurrence_id_length CHECK (((recurrence_id IS NULL) OR ((char_length(recurrence_id) >= 10) AND (char_length(recurrence_id) <= 40)))),
    CONSTRAINT calendar_events_recurrence_until_valid CHECK (((recurrence_until IS NULL) OR ((rrule IS NOT NULL) AND (recurrence_until >= range_end)))),
    CONSTRAINT calendar_events_reminders_valid CHECK (((reminders IS NULL) OR ((jsonb_typeof(reminders) = 'array'::text) AND (jsonb_array_length(reminders) <= 10)))),
    CONSTRAINT calendar_events_removed_facts CHECK (((removed_at IS NULL) = (removed_by_user_id IS NULL))),
    CONSTRAINT calendar_events_rrule_valid CHECK (((rrule IS NULL) OR ((char_length(rrule) <= 500) AND (strpos(rrule, 'FREQ='::text) > 0)))),
    CONSTRAINT calendar_events_time_zone_length CHECK (((time_zone IS NULL) OR ((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64)))),
    CONSTRAINT calendar_events_title_valid CHECK ((((char_length(title) >= 1) AND (char_length(title) <= 200)) AND (btrim(title) <> ''::text))),
    CONSTRAINT calendar_events_version_positive CHECK ((version >= 1))
);


--
-- Name: card_settlement_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.card_settlement_sources (
    id text NOT NULL,
    card_settlement_id text NOT NULL,
    recorded_settlement_id text NOT NULL,
    amount numeric(20,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_settlement_sources_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: card_settlements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.card_settlements (
    id text NOT NULL,
    document_id text,
    journal_id text,
    clearing_amount numeric(20,2) NOT NULL,
    fee_amount numeric(20,2) DEFAULT 0 NOT NULL,
    bank_amount numeric(20,2) NOT NULL,
    terminal_reference text,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT card_settlements_check CHECK (((bank_amount + fee_amount) = clearing_amount)),
    CONSTRAINT card_settlements_clearing_amount_check CHECK ((clearing_amount > (0)::numeric)),
    CONSTRAINT card_settlements_fee_amount_check CHECK ((fee_amount >= (0)::numeric)),
    CONSTRAINT card_settlements_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'failed'::text, 'reconciled'::text])))
);


--
-- Name: cash_session_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_session_movements (
    id text NOT NULL,
    session_id text NOT NULL,
    movement_kind text NOT NULL,
    amount numeric(20,2) NOT NULL,
    document_id text,
    journal_id text,
    memo text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT cash_session_movements_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT cash_session_movements_movement_kind_check CHECK ((movement_kind = ANY (ARRAY['in'::text, 'out'::text, 'tip_payout'::text])))
);


--
-- Name: cash_session_z_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_session_z_reports (
    session_id text NOT NULL,
    z_number integer NOT NULL,
    report jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cash_session_z_reports_number_positive CHECK ((z_number > 0)),
    CONSTRAINT cash_session_z_reports_report_object CHECK ((jsonb_typeof(report) = 'object'::text))
);


--
-- Name: cash_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_sessions (
    id text NOT NULL,
    opened_by_user_id text NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    closed_by_user_id text,
    opening_cash numeric(20,2) NOT NULL,
    status text NOT NULL,
    counted_cash numeric(20,2),
    expected_cash numeric(20,2),
    variance_amount numeric(20,2),
    variance_document_id text,
    notes text DEFAULT ''::text NOT NULL,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    CONSTRAINT cash_sessions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text]))),
    CONSTRAINT cash_sessions_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: catalog_base_units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_base_units (
    id text NOT NULL,
    name text NOT NULL,
    symbol text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_base_units_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80))),
    CONSTRAINT catalog_base_units_symbol_check CHECK (((length(btrim(symbol)) >= 1) AND (length(btrim(symbol)) <= 20)))
);


--
-- Name: catalog_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_categories (
    id text NOT NULL,
    name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    colour text,
    icon text,
    CONSTRAINT catalog_categories_colour_valid CHECK (((colour IS NULL) OR (colour = ANY (ARRAY['secondary'::text, 'outline'::text, 'info'::text, 'success'::text, 'warning'::text, 'destructive'::text])))),
    CONSTRAINT catalog_categories_icon_valid CHECK (((icon IS NULL) OR (icon ~ '^[a-z][a-z0-9-]{0,39}$'::text))),
    CONSTRAINT catalog_categories_name_check CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT catalog_categories_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: catalog_import_commits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_import_commits (
    actor_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_import_commits_idempotency_key_check CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))
);


--
-- Name: catalog_pack_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_pack_versions (
    id text NOT NULL,
    pack_key text NOT NULL,
    version integer NOT NULL,
    variant_id text NOT NULL,
    name text NOT NULL,
    symbol text NOT NULL,
    stock_numerator bigint NOT NULL,
    stock_denominator bigint NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    superseded_by_id text,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_pack_versions_check CHECK (((is_active AND (superseded_by_id IS NULL)) OR (NOT is_active))),
    CONSTRAINT catalog_pack_versions_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80))),
    CONSTRAINT catalog_pack_versions_stock_denominator_check CHECK ((stock_denominator > 0)),
    CONSTRAINT catalog_pack_versions_stock_numerator_check CHECK ((stock_numerator > 0)),
    CONSTRAINT catalog_pack_versions_symbol_check CHECK (((length(btrim(symbol)) >= 1) AND (length(btrim(symbol)) <= 20))),
    CONSTRAINT catalog_pack_versions_version_check CHECK ((version > 0))
);


--
-- Name: catalog_unit_mutations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.catalog_unit_mutations (
    actor_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    operation text NOT NULL,
    payload_hash text NOT NULL,
    result_entity_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT catalog_unit_mutations_idempotency_key_check CHECK (((length(btrim(idempotency_key)) >= 1) AND (length(btrim(idempotency_key)) <= 80))),
    CONSTRAINT catalog_unit_mutations_operation_check CHECK ((operation = ANY (ARRAY['configure_variant'::text, 'create_pack'::text, 'revise_pack'::text])))
);


--
-- Name: credit_limit_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_limit_overrides (
    id text NOT NULL,
    document_id text NOT NULL,
    party_id text NOT NULL,
    actor_user_id text NOT NULL,
    reason text NOT NULL,
    credit_limit numeric(20,2) NOT NULL,
    open_exposure numeric(20,2) NOT NULL,
    proposed_on_account numeric(20,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_limit_overrides_credit_limit_check CHECK ((credit_limit >= (0)::numeric)),
    CONSTRAINT credit_limit_overrides_open_exposure_check CHECK ((open_exposure >= (0)::numeric)),
    CONSTRAINT credit_limit_overrides_proposed_on_account_check CHECK ((proposed_on_account > (0)::numeric)),
    CONSTRAINT credit_limit_overrides_reason_check CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);


--
-- Name: custom_properties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_properties (
    id text NOT NULL,
    record_kind text NOT NULL,
    name text NOT NULL,
    property_type text NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    "position" integer NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text NOT NULL,
    updated_by_user_id text NOT NULL,
    target_kind text,
    archived_at timestamp with time zone,
    archived_by_user_id text,
    idempotency_key text,
    request_hash text,
    id_prefix text,
    next_number integer DEFAULT 1 NOT NULL,
    source jsonb,
    CONSTRAINT custom_properties_archive_facts CHECK (((archived_at IS NULL) = (archived_by_user_id IS NULL))),
    CONSTRAINT custom_properties_id_prefix_valid CHECK (((id_prefix IS NULL) OR ((property_type = 'unique_id'::text) AND (id_prefix ~ '^[A-Za-z0-9]{1,10}$'::text)))),
    CONSTRAINT custom_properties_idempotency_facts CHECK (((idempotency_key IS NULL) = (request_hash IS NULL))),
    CONSTRAINT custom_properties_idempotency_key_length CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT custom_properties_name_valid CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 60)))),
    CONSTRAINT custom_properties_next_number_valid CHECK ((next_number >= 1)),
    CONSTRAINT custom_properties_options_valid CHECK (((jsonb_typeof(options) = 'array'::text) AND ((property_type = ANY (ARRAY['select'::text, 'multi_select'::text, 'status'::text])) OR (jsonb_array_length(options) = 0)))),
    CONSTRAINT custom_properties_position_valid CHECK (("position" >= 0)),
    CONSTRAINT custom_properties_record_kind_valid CHECK ((record_kind = ANY (ARRAY['customer'::text, 'supplier'::text, 'catalog_item'::text, 'catalog_product'::text, 'catalog_brand'::text, 'catalog_category'::text, 'catalog_service'::text, 'device'::text, 'sale'::text, 'purchase'::text, 'quote'::text, 'purchase_order'::text]))),
    CONSTRAINT custom_properties_source_valid CHECK ((((property_type = ANY (ARRAY['lookup'::text, 'rollup'::text])) = (source IS NOT NULL)) AND ((source IS NULL) OR (jsonb_typeof(source) = 'object'::text)))),
    CONSTRAINT custom_properties_target_kind_valid CHECK ((((property_type = 'relation'::text) = (target_kind IS NOT NULL)) AND ((target_kind IS NULL) OR (target_kind = ANY (ARRAY['customer'::text, 'supplier'::text, 'catalog_item'::text, 'catalog_product'::text, 'catalog_brand'::text, 'catalog_category'::text, 'catalog_service'::text, 'device'::text, 'sale'::text, 'purchase'::text, 'quote'::text, 'purchase_order'::text]))))),
    CONSTRAINT custom_properties_type_valid CHECK ((property_type = ANY (ARRAY['text'::text, 'number'::text, 'money'::text, 'select'::text, 'multi_select'::text, 'date'::text, 'checkbox'::text, 'phone'::text, 'email'::text, 'url'::text, 'relation'::text, 'status'::text, 'person'::text, 'unique_id'::text, 'lookup'::text, 'rollup'::text]))),
    CONSTRAINT custom_properties_version_valid CHECK ((version >= 1))
);


--
-- Name: custom_property_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_property_access (
    property_id text NOT NULL,
    role text NOT NULL,
    access text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text NOT NULL,
    CONSTRAINT custom_property_access_access_check CHECK ((access = ANY (ARRAY['read'::text, 'hidden'::text]))),
    CONSTRAINT custom_property_access_role_check CHECK ((role = ANY (ARRAY['accountant'::text, 'cashier'::text])))
);


--
-- Name: custom_property_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_property_links (
    property_id text NOT NULL,
    record_id text NOT NULL,
    target_id text NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text NOT NULL,
    CONSTRAINT custom_property_links_position_valid CHECK (("position" >= 0)),
    CONSTRAINT custom_property_links_target_valid CHECK ((target_id <> ''::text))
);


--
-- Name: custom_property_values; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_property_values (
    property_id text NOT NULL,
    record_id text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text NOT NULL,
    CONSTRAINT custom_property_values_value_valid CHECK ((jsonb_typeof(value) = ANY (ARRAY['string'::text, 'boolean'::text, 'array'::text])))
);


--
-- Name: customer_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customer_groups (
    id text NOT NULL,
    name text NOT NULL,
    price_group_id text,
    payment_terms_days integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    credit_limit numeric(20,2),
    CONSTRAINT customer_groups_credit_limit_check CHECK (((credit_limit IS NULL) OR (credit_limit >= (0)::numeric))),
    CONSTRAINT customer_groups_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT customer_groups_payment_terms_days_check CHECK (((payment_terms_days >= 0) AND (payment_terms_days <= 3650)))
);


--
-- Name: database_view_sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.database_view_sets (
    id text NOT NULL,
    register text NOT NULL,
    user_id text,
    views jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    CONSTRAINT database_view_sets_register_valid CHECK ((register ~ '^[a-z0-9][a-z0-9._:-]{0,119}$'::text)),
    CONSTRAINT database_view_sets_version_valid CHECK ((version >= 1)),
    CONSTRAINT database_view_sets_views_valid CHECK (((jsonb_typeof(views) = 'array'::text) AND (jsonb_array_length(views) > 0)))
);


--
-- Name: device_identifier_corrections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_identifier_corrections (
    id text NOT NULL,
    device_id text NOT NULL,
    identifier_id text,
    identifier_type text NOT NULL,
    old_value text NOT NULL,
    new_value text NOT NULL,
    reason text NOT NULL,
    corrected_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_user_id text NOT NULL,
    CONSTRAINT device_identifier_corrections_identifier_type_check CHECK ((identifier_type = ANY (ARRAY['imei'::text, 'serial'::text])))
);


--
-- Name: device_identifiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_identifiers (
    id text NOT NULL,
    device_id text NOT NULL,
    identifier_type text NOT NULL,
    value text NOT NULL,
    manufacturer_scope text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT device_identifiers_check CHECK ((((identifier_type = 'imei'::text) AND (manufacturer_scope IS NULL)) OR ((identifier_type = 'serial'::text) AND (manufacturer_scope IS NOT NULL) AND (manufacturer_scope <> ''::text)))),
    CONSTRAINT device_identifiers_identifier_type_check CHECK ((identifier_type = ANY (ARRAY['imei'::text, 'serial'::text]))),
    CONSTRAINT device_identifiers_value_check CHECK ((value <> ''::text))
);


--
-- Name: device_warranties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_warranties (
    id text NOT NULL,
    device_id text NOT NULL,
    policy_id text,
    sale_document_id text,
    starts_on date,
    ends_on date,
    coverage_text text DEFAULT ''::text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT device_warranties_status_check CHECK ((status = ANY (ARRAY['none'::text, 'active'::text, 'expired'::text, 'voided'::text])))
);


--
-- Name: devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.devices (
    id text NOT NULL,
    variant_id text NOT NULL,
    condition_at_acquisition text NOT NULL,
    status text NOT NULL,
    acquisition_cost numeric(20,2),
    current_cost numeric(20,2),
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id text,
    location_provenance text,
    CONSTRAINT devices_condition_at_acquisition_check CHECK ((condition_at_acquisition = ANY (ARRAY['new'::text, 'used'::text, 'refurbished'::text]))),
    CONSTRAINT devices_location_provenance_valid CHECK (((location_provenance IS NULL) OR (location_provenance = ANY (ARRAY['legacy_current_shop_backfill'::text, 'captured_current_shop'::text, 'inherited_original_event'::text, 'inherited_device_state'::text, 'stocktake_posting'::text, 'standalone_adjustment'::text, 'transfer_dispatch'::text, 'transfer_receipt'::text, 'transfer_return'::text])))),
    CONSTRAINT devices_status_check CHECK ((status = ANY (ARRAY['available'::text, 'return_hold'::text, 'in_transit'::text, 'sold'::text, 'returned_to_supplier'::text, 'written_off'::text]))),
    CONSTRAINT devices_stock_location_state_valid CHECK ((((status = ANY (ARRAY['available'::text, 'return_hold'::text, 'in_transit'::text])) AND (location_id IS NOT NULL) AND (location_provenance IS NOT NULL)) OR ((status <> ALL (ARRAY['available'::text, 'return_hold'::text, 'in_transit'::text])) AND (location_id IS NULL) AND (location_provenance IS NULL))))
);


--
-- Name: dining_tables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dining_tables (
    id text NOT NULL,
    label text NOT NULL,
    area text,
    seats integer,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT dining_tables_area_valid CHECK (((area IS NULL) OR (((char_length(area) >= 1) AND (char_length(area) <= 40)) AND (area = btrim(area))))),
    CONSTRAINT dining_tables_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT dining_tables_label_valid CHECK ((((char_length(label) >= 1) AND (char_length(label) <= 40)) AND (label = btrim(label)))),
    CONSTRAINT dining_tables_seats_valid CHECK (((seats IS NULL) OR ((seats >= 1) AND (seats <= 99)))),
    CONSTRAINT dining_tables_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: document_artifact_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_artifact_requests (
    business_id text NOT NULL,
    actor_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    document_id text NOT NULL,
    artifact_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: document_artifacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_artifacts (
    id text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    snapshot_version integer NOT NULL,
    snapshot_checksum text NOT NULL,
    input_checksum text NOT NULL,
    template text NOT NULL,
    template_version integer NOT NULL,
    paper text NOT NULL,
    pdf_checksum text NOT NULL,
    storage_key text NOT NULL,
    pdf_bytes bytea NOT NULL,
    byte_length bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_artifacts_byte_length_check CHECK (((byte_length >= 16) AND (byte_length <= 10000000))),
    CONSTRAINT document_artifacts_check CHECK ((octet_length(pdf_bytes) = byte_length)),
    CONSTRAINT document_artifacts_input_checksum_check CHECK ((input_checksum ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_artifacts_paper_check CHECK ((paper = ANY (ARRAY['a4'::text, 'a5'::text, 'thermal'::text]))),
    CONSTRAINT document_artifacts_pdf_checksum_check CHECK ((pdf_checksum ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_artifacts_snapshot_checksum_check CHECK ((snapshot_checksum ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_artifacts_snapshot_version_check CHECK ((snapshot_version >= 0)),
    CONSTRAINT document_artifacts_template_check CHECK ((template = ANY (ARRAY['simple'::text, 'detailed'::text]))),
    CONSTRAINT document_artifacts_template_version_check CHECK ((template_version = 1))
);


--
-- Name: document_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_deliveries (
    id text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    actor_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    snapshot_version integer NOT NULL,
    snapshot_checksum text NOT NULL,
    render_snapshot jsonb NOT NULL,
    input_checksum text NOT NULL,
    template text NOT NULL,
    template_version integer NOT NULL,
    paper text NOT NULL,
    recipient_email text NOT NULL,
    recipient_name text,
    purpose text NOT NULL,
    quote_grant_id text,
    quote_revision integer,
    sealed_notification text,
    artifact_id text,
    version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 8 NOT NULL,
    retry_at timestamp with time zone DEFAULT now(),
    lease_owner text,
    lease_until timestamp with time zone,
    claim_version bigint DEFAULT 0 NOT NULL,
    provider_message_id text,
    provider_accepted_at timestamp with time zone,
    delivered_confirmed_at timestamp with time zone,
    last_error_code text,
    local_captured_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT document_deliveries_check CHECK (((lease_owner IS NULL) = (lease_until IS NULL))),
    CONSTRAINT document_deliveries_check1 CHECK (((purpose = 'quote_approval'::text) = ((quote_grant_id IS NOT NULL) AND (quote_revision IS NOT NULL)))),
    CONSTRAINT document_deliveries_check2 CHECK (((purpose <> 'quote_approval'::text) OR ((sealed_notification IS NOT NULL) OR (status = ANY (ARRAY['provider_accepted'::text, 'delivered_confirmed'::text, 'bounced'::text, 'suppressed'::text, 'failed'::text, 'uncertain'::text]))))),
    CONSTRAINT document_deliveries_input_checksum_check CHECK ((input_checksum ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_deliveries_max_attempts_check CHECK (((max_attempts >= 1) AND (max_attempts <= 16))),
    CONSTRAINT document_deliveries_paper_check CHECK ((paper = ANY (ARRAY['a4'::text, 'a5'::text, 'thermal'::text]))),
    CONSTRAINT document_deliveries_purpose_check CHECK ((purpose = ANY (ARRAY['document'::text, 'quote_approval'::text, 'reminder'::text]))),
    CONSTRAINT document_deliveries_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_deliveries_snapshot_checksum_check CHECK ((snapshot_checksum ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_deliveries_snapshot_version_check CHECK ((snapshot_version >= 0)),
    CONSTRAINT document_deliveries_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'rendering'::text, 'ready'::text, 'dispatching'::text, 'provider_accepted'::text, 'delivered_confirmed'::text, 'bounced'::text, 'retry'::text, 'failed'::text, 'uncertain'::text, 'suppressed'::text]))),
    CONSTRAINT document_deliveries_template_check CHECK ((template = ANY (ARRAY['simple'::text, 'detailed'::text]))),
    CONSTRAINT document_deliveries_template_version_check CHECK ((template_version = 1)),
    CONSTRAINT document_deliveries_version_check CHECK ((version > 0))
);


--
-- Name: document_delivery_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_delivery_attempts (
    id text NOT NULL,
    delivery_id text NOT NULL,
    ordinal integer NOT NULL,
    claim_version bigint NOT NULL,
    lease_owner text NOT NULL,
    dedupe_key text NOT NULL,
    stage text NOT NULL,
    send_started_at timestamp with time zone,
    ended_at timestamp with time zone,
    outcome text,
    error_code text,
    provider_message_id text,
    artifact_checksum text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_delivery_attempts_ordinal_check CHECK ((ordinal > 0)),
    CONSTRAINT document_delivery_attempts_stage_check CHECK ((stage = ANY (ARRAY['rendering'::text, 'ready'::text, 'dispatching'::text, 'complete'::text])))
);


--
-- Name: document_delivery_confirmations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_delivery_confirmations (
    business_id text NOT NULL,
    event_id text NOT NULL,
    event_hash text NOT NULL,
    document_id text NOT NULL,
    delivery_id text NOT NULL,
    provider_message_id text NOT NULL,
    outcome text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_delivery_confirmations_event_hash_check CHECK ((event_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT document_delivery_confirmations_outcome_check CHECK ((outcome = ANY (ARRAY['delivered_confirmed'::text, 'bounced'::text])))
);


--
-- Name: document_delivery_deadletters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_delivery_deadletters (
    delivery_id text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    attempt_id text,
    error_code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: document_delivery_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_delivery_events (
    id text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    delivery_id text NOT NULL,
    actor_id text,
    event_kind text NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: document_delivery_retry_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_delivery_retry_requests (
    business_id text NOT NULL,
    actor_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    delivery_id text NOT NULL,
    resulting_version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: document_event_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_event_outbox (
    id text NOT NULL,
    document_id text NOT NULL,
    snapshot_version integer NOT NULL,
    event_type text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_event_outbox_event_type_check CHECK ((event_type = 'document.issued'::text))
);


--
-- Name: document_issue_presentations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_issue_presentations (
    document_id text NOT NULL,
    customer_reference text,
    customer_notes text,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_issue_presentations_not_empty CHECK (((customer_reference IS NOT NULL) OR (customer_notes IS NOT NULL))),
    CONSTRAINT document_issue_presentations_notes_valid CHECK (((customer_notes IS NULL) OR (((char_length(customer_notes) >= 1) AND (char_length(customer_notes) <= 2000)) AND (btrim(customer_notes) <> ''::text)))),
    CONSTRAINT document_issue_presentations_reference_valid CHECK (((customer_reference IS NULL) OR (((char_length(customer_reference) >= 1) AND (char_length(customer_reference) <= 200)) AND (btrim(customer_reference) <> ''::text))))
);


--
-- Name: document_issue_sale_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_issue_sale_channels (
    document_id text NOT NULL,
    channel_id text NOT NULL,
    channel_name text NOT NULL,
    commission_percent numeric(5,2) NOT NULL,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_issue_sale_channels_commission_valid CHECK (((commission_percent >= (0)::numeric) AND (commission_percent <= (100)::numeric))),
    CONSTRAINT document_issue_sale_channels_name_valid CHECK (((char_length(channel_name) >= 1) AND (char_length(channel_name) <= 60)))
);


--
-- Name: document_issue_service_facts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_issue_service_facts (
    document_id text NOT NULL,
    business_date date NOT NULL,
    order_number integer NOT NULL,
    order_type text NOT NULL,
    table_label text,
    guests integer,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_issue_service_facts_guests_valid CHECK (((guests IS NULL) OR ((guests >= 1) AND (guests <= 99)))),
    CONSTRAINT document_issue_service_facts_number_positive CHECK ((order_number > 0)),
    CONSTRAINT document_issue_service_facts_order_type_valid CHECK ((order_type = ANY (ARRAY['dine_in'::text, 'takeaway'::text, 'delivery'::text]))),
    CONSTRAINT document_issue_service_facts_table_label_valid CHECK (((table_label IS NULL) OR (((char_length(table_label) >= 1) AND (char_length(table_label) <= 40)) AND (table_label = btrim(table_label)))))
);


--
-- Name: document_issue_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_issue_snapshots (
    document_id text NOT NULL,
    snapshot_version integer DEFAULT 1 NOT NULL,
    issuer jsonb NOT NULL,
    customer jsonb,
    tax_status text NOT NULL,
    tax_applied boolean NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_offer jsonb,
    issuer_presentation jsonb,
    CONSTRAINT document_issue_snapshots_accepted_offer_check CHECK (((accepted_offer IS NULL) OR (jsonb_typeof(accepted_offer) = 'object'::text))),
    CONSTRAINT document_issue_snapshots_issuer_presentation_object CHECK (((issuer_presentation IS NULL) OR ((jsonb_typeof(issuer_presentation) = 'object'::text) AND (issuer_presentation <> '{}'::jsonb)))),
    CONSTRAINT document_issue_snapshots_snapshot_version_check CHECK ((snapshot_version = 1)),
    CONSTRAINT document_issue_snapshots_tax_applied_check CHECK ((NOT tax_applied))
);


--
-- Name: document_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_lines (
    id text NOT NULL,
    document_id text NOT NULL,
    line_no integer NOT NULL,
    line_kind text NOT NULL,
    variant_id text,
    device_id text,
    service_id text,
    account_id text,
    quantity numeric(20,4) DEFAULT 0 NOT NULL,
    unit_price numeric(20,2) DEFAULT 0 NOT NULL,
    unit_cost numeric(20,2),
    line_amount numeric(20,2) DEFAULT 0 NOT NULL,
    memo text DEFAULT ''::text NOT NULL,
    identity_snapshot jsonb,
    pricing_snapshot jsonb,
    CONSTRAINT document_lines_charge_valid CHECK (((line_kind <> 'charge'::text) OR ((memo = ANY (ARRAY['service_charge'::text, 'tip'::text])) AND (variant_id IS NULL) AND (device_id IS NULL) AND (service_id IS NULL)))),
    CONSTRAINT document_lines_line_kind_check CHECK ((line_kind = ANY (ARRAY['device'::text, 'accessory'::text, 'service'::text, 'account'::text, 'settlement'::text, 'charge'::text]))),
    CONSTRAINT document_lines_line_no_check CHECK ((line_no > 0))
);


--
-- Name: document_lot_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_lot_allocations (
    id text NOT NULL,
    document_id text NOT NULL,
    variant_id text NOT NULL,
    lot_id text,
    location_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    CONSTRAINT document_lot_allocations_quantity_check CHECK ((quantity <> (0)::numeric))
);


--
-- Name: document_number_series; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_number_series (
    doc_type text NOT NULL,
    prefix text NOT NULL,
    last_value bigint NOT NULL,
    CONSTRAINT document_number_series_last_value_check CHECK ((last_value >= 0)),
    CONSTRAINT document_number_series_prefix_check CHECK ((prefix ~ '^[A-Z][A-Z0-9_]{0,15}$'::text))
);


--
-- Name: document_payment_terms_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_payment_terms_overrides (
    document_id text NOT NULL,
    override_kind text NOT NULL,
    payment_terms_days integer NOT NULL,
    due_on date NOT NULL,
    created_by_user_id text NOT NULL,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_payment_terms_overrides_days_valid CHECK (((payment_terms_days >= 0) AND (payment_terms_days <= 3650))),
    CONSTRAINT document_payment_terms_overrides_kind_valid CHECK ((override_kind = ANY (ARRAY['payment_terms_days'::text, 'due_on'::text])))
);


--
-- Name: document_render_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_render_revisions (
    document_id text NOT NULL,
    revision integer NOT NULL,
    correction_id text NOT NULL,
    render_document jsonb NOT NULL,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT document_render_revisions_identity CHECK ((((render_document ->> 'document_id'::text) = document_id) AND ((render_document -> 'snapshot_version'::text) = to_jsonb(revision)))),
    CONSTRAINT document_render_revisions_revision_check CHECK ((revision >= 2))
);


--
-- Name: document_render_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_render_snapshots (
    document_id text NOT NULL,
    snapshot_version integer NOT NULL,
    render_document jsonb NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_render_snapshots_snapshot_version_check CHECK ((snapshot_version = 1))
);


--
-- Name: documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents (
    id text NOT NULL,
    doc_type text NOT NULL,
    status text NOT NULL,
    doc_number text NOT NULL,
    period_id text,
    party_id text,
    originating_document_id text,
    linked_document_id text,
    reversed_by_document_id text,
    currency text DEFAULT public.business_currency() NOT NULL,
    memo text DEFAULT ''::text NOT NULL,
    offset_amount numeric(20,2),
    posted_at timestamp with time zone,
    posted_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    backdate_reason text,
    CONSTRAINT documents_currency_valid CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT documents_doc_type_check CHECK ((doc_type = ANY (ARRAY['supplier_purchase'::text, 'customer_purchase'::text, 'sale'::text, 'sale_return'::text, 'purchase_return'::text, 'customer_receipt'::text, 'supplier_payment'::text, 'customer_deposit'::text, 'supplier_advance'::text, 'customer_deposit_refund'::text, 'supplier_advance_refund'::text, 'cash_expense'::text, 'card_settlement'::text, 'inventory_adjustment'::text, 'opening_balance'::text, 'accountant_journal'::text, 'trade_in_offset'::text, 'warranty_claim'::text, 'reversal'::text, 'cash_movement'::text, 'cash_variance'::text, 'sale_credit_note'::text]))),
    CONSTRAINT documents_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'posted'::text, 'reversed'::text]))),
    CONSTRAINT documents_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: expense_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_categories (
    id text NOT NULL,
    name text NOT NULL,
    account_id text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    updated_by_user_id text,
    CONSTRAINT expense_categories_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);


--
-- Name: expense_document_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_document_categories (
    document_id text NOT NULL,
    category_id text,
    category_name_snapshot text NOT NULL,
    account_id_snapshot text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fulfillment_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fulfillment_events (
    id text NOT NULL,
    fulfillment_id text NOT NULL,
    from_status text,
    to_status text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    actor_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fulfillment_record_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fulfillment_record_lines (
    id text NOT NULL,
    fulfillment_id text NOT NULL,
    document_line_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    CONSTRAINT fulfillment_record_lines_quantity_check CHECK ((quantity > (0)::numeric))
);


--
-- Name: fulfillment_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fulfillment_records (
    id text NOT NULL,
    sale_document_id text NOT NULL,
    mode text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    address_snapshot text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_by_user_id text NOT NULL,
    updated_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fulfillment_records_mode_check CHECK ((mode = ANY (ARRAY['pickup'::text, 'delivery'::text, 'immediate_service'::text]))),
    CONSTRAINT fulfillment_records_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'collected'::text, 'out_for_delivery'::text, 'delivered'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT fulfillment_records_version_check CHECK ((version > 0))
);


--
-- Name: fulfillment_transition_idempotency; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fulfillment_transition_idempotency (
    actor_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    fulfillment_id text NOT NULL,
    resulting_version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.idempotency_keys (
    actor_user_id text NOT NULL,
    request_key text NOT NULL,
    payload_hash text NOT NULL,
    journal_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    document_id text
);


--
-- Name: inventory_adjustment_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_adjustment_lines (
    id text NOT NULL,
    adjustment_id text NOT NULL,
    variant_id text NOT NULL,
    device_id text,
    quantity_change numeric(20,4) NOT NULL,
    unit_cost numeric(20,2),
    value_amount numeric(20,2) NOT NULL,
    CONSTRAINT inventory_adjustment_lines_check CHECK (((device_id IS NULL) OR ((device_id IS NOT NULL) AND (quantity_change = ANY (ARRAY[(1)::numeric, ('-1'::integer)::numeric])) AND (unit_cost IS NULL)))),
    CONSTRAINT inventory_adjustment_lines_quantity_change_check CHECK ((quantity_change <> (0)::numeric)),
    CONSTRAINT inventory_adjustment_lines_unit_cost_check CHECK (((unit_cost IS NULL) OR (unit_cost >= (0)::numeric)))
);


--
-- Name: inventory_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_adjustments (
    id text NOT NULL,
    location_id text NOT NULL,
    reason_code text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    period_id text NOT NULL,
    document_id text,
    journal_id text,
    idempotency_key text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_adjustments_check CHECK (((reason_code <> 'other'::text) OR (char_length(btrim(note)) >= 1))),
    CONSTRAINT inventory_adjustments_note_check CHECK (((note = btrim(note)) AND (char_length(note) <= 500))),
    CONSTRAINT inventory_adjustments_reason_code_check CHECK ((reason_code = ANY (ARRAY['count_correction'::text, 'damage'::text, 'loss'::text, 'found_stock'::text, 'other'::text, 'waste'::text, 'staff_meal'::text, 'comp'::text])))
);


--
-- Name: inventory_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_locations (
    id text NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    updated_by_user_id text,
    CONSTRAINT inventory_locations_code_format CHECK (((code = upper(btrim(code))) AND (code ~ '^[A-Z0-9][A-Z0-9-]{1,23}$'::text))),
    CONSTRAINT inventory_locations_name_format CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 120))))
);


--
-- Name: inventory_lot_attributions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_lot_attributions (
    id text NOT NULL,
    variant_id text NOT NULL,
    location_id text NOT NULL,
    to_lot_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text,
    payload_hash text DEFAULT ''::text NOT NULL,
    CONSTRAINT inventory_lot_attributions_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT inventory_lot_attributions_reason_check CHECK (((reason = btrim(reason)) AND (char_length(reason) <= 500)))
);


--
-- Name: inventory_lot_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_lot_events (
    id text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    variant_id text NOT NULL,
    location_id text NOT NULL,
    lot_id text,
    quantity numeric(20,4) NOT NULL,
    event_kind text NOT NULL,
    document_id text,
    transfer_id text,
    note text DEFAULT ''::text NOT NULL,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_lot_events_quantity_check CHECK ((quantity <> (0)::numeric))
);


--
-- Name: inventory_lots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_lots (
    id text NOT NULL,
    variant_id text NOT NULL,
    supplier_id text,
    supplier_lot_code text NOT NULL,
    expiry_date date,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_lots_supplier_lot_code_check CHECK (((supplier_lot_code = btrim(supplier_lot_code)) AND ((char_length(supplier_lot_code) >= 1) AND (char_length(supplier_lot_code) <= 120))))
);


--
-- Name: inventory_transfer_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_transfer_actions (
    actor_user_id text NOT NULL,
    request_key text NOT NULL,
    transfer_id text NOT NULL,
    action text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: inventory_transfer_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_transfer_lines (
    id text NOT NULL,
    transfer_id text NOT NULL,
    variant_id text NOT NULL,
    device_id text,
    requested_quantity numeric(20,4) NOT NULL,
    dispatched_quantity numeric(20,4) DEFAULT 0 NOT NULL,
    received_quantity numeric(20,4) DEFAULT 0 NOT NULL,
    returned_quantity numeric(20,4) DEFAULT 0 NOT NULL,
    lost_quantity numeric(20,4) DEFAULT 0 NOT NULL,
    carried_unit_cost numeric(20,2) DEFAULT 0 NOT NULL,
    carried_value numeric(20,2) DEFAULT 0 NOT NULL,
    received_value numeric(20,2) DEFAULT 0 NOT NULL,
    returned_value numeric(20,2) DEFAULT 0 NOT NULL,
    lost_value numeric(20,2) DEFAULT 0 NOT NULL,
    lot_legacy_remaining numeric(20,4) DEFAULT 0 NOT NULL,
    CONSTRAINT inventory_transfer_lines_carried_unit_cost_check CHECK ((carried_unit_cost >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_carried_value_check CHECK ((carried_value >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_check CHECK (((device_id IS NULL) OR ((device_id IS NOT NULL) AND (requested_quantity = (1)::numeric)))),
    CONSTRAINT inventory_transfer_lines_check1 CHECK ((dispatched_quantity <= requested_quantity)),
    CONSTRAINT inventory_transfer_lines_check2 CHECK ((((received_quantity + returned_quantity) + lost_quantity) <= dispatched_quantity)),
    CONSTRAINT inventory_transfer_lines_dispatched_quantity_check CHECK ((dispatched_quantity >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_legacy_remaining_valid CHECK ((lot_legacy_remaining >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_lost_quantity_check CHECK ((lost_quantity >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_lost_value_check CHECK ((lost_value >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_received_quantity_check CHECK ((received_quantity >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_received_value_check CHECK ((received_value >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_requested_quantity_check CHECK ((requested_quantity > (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_returned_quantity_check CHECK ((returned_quantity >= (0)::numeric)),
    CONSTRAINT inventory_transfer_lines_returned_value_check CHECK ((returned_value >= (0)::numeric))
);


--
-- Name: inventory_transfers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_transfers (
    id text NOT NULL,
    source_location_id text NOT NULL,
    dest_location_id text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    idempotency_key text,
    created_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dispatched_at timestamp with time zone,
    completed_at timestamp with time zone,
    CONSTRAINT inventory_transfers_check CHECK ((source_location_id <> dest_location_id)),
    CONSTRAINT inventory_transfers_note_check CHECK (((note = btrim(note)) AND (char_length(note) <= 500))),
    CONSTRAINT inventory_transfers_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'dispatched'::text, 'partially_received'::text, 'received'::text, 'closed'::text, 'cancelled'::text])))
);


--
-- Name: invoice_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_drafts (
    id text NOT NULL,
    status text NOT NULL,
    version integer NOT NULL,
    party_id text,
    content jsonb NOT NULL,
    line_count integer NOT NULL,
    estimated_gross numeric(20,2),
    created_by_user_id text NOT NULL,
    updated_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    consumed_document_id text,
    consumed_by_user_id text,
    consumed_at timestamp with time zone,
    discarded_by_user_id text,
    discarded_at timestamp with time zone,
    CONSTRAINT invoice_drafts_consumed_facts CHECK ((((status = 'consumed'::text) = (consumed_document_id IS NOT NULL)) AND ((consumed_document_id IS NULL) = (consumed_by_user_id IS NULL)) AND ((consumed_document_id IS NULL) = (consumed_at IS NULL)))),
    CONSTRAINT invoice_drafts_content_object CHECK (((jsonb_typeof(content) = 'object'::text) AND (octet_length((content)::text) <= 262144))),
    CONSTRAINT invoice_drafts_discarded_facts CHECK ((((status = 'discarded'::text) = (discarded_at IS NOT NULL)) AND ((discarded_at IS NULL) = (discarded_by_user_id IS NULL)))),
    CONSTRAINT invoice_drafts_estimated_gross_valid CHECK (((estimated_gross IS NULL) OR (estimated_gross >= (0)::numeric))),
    CONSTRAINT invoice_drafts_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT invoice_drafts_idempotency_key_length CHECK (((length(idempotency_key) >= 1) AND (length(idempotency_key) <= 80))),
    CONSTRAINT invoice_drafts_line_count_valid CHECK (((line_count >= 0) AND (line_count <= 200))),
    CONSTRAINT invoice_drafts_payload_hash_valid CHECK ((payload_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_drafts_status_valid CHECK ((status = ANY (ARRAY['open'::text, 'consumed'::text, 'discarded'::text]))),
    CONSTRAINT invoice_drafts_updated_after_created CHECK ((updated_at >= created_at)),
    CONSTRAINT invoice_drafts_version_positive CHECK ((version > 0))
);


--
-- Name: invoice_payment_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_payment_reminders (
    id text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    delivery_id text NOT NULL,
    recipient_email text NOT NULL,
    staff_message text,
    subject text NOT NULL,
    body text NOT NULL,
    outstanding_amount numeric(20,2) NOT NULL,
    due_on date,
    created_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT invoice_payment_reminders_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 8000))),
    CONSTRAINT invoice_payment_reminders_business_id_check CHECK (((length(business_id) >= 1) AND (length(business_id) <= 128))),
    CONSTRAINT invoice_payment_reminders_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT invoice_payment_reminders_idempotency_key_check CHECK (((length(idempotency_key) >= 1) AND (length(idempotency_key) <= 80))),
    CONSTRAINT invoice_payment_reminders_message_length CHECK (((staff_message IS NULL) OR (((char_length(staff_message) >= 1) AND (char_length(staff_message) <= 1000)) AND (btrim(staff_message) <> ''::text)))),
    CONSTRAINT invoice_payment_reminders_outstanding_amount_check CHECK ((outstanding_amount > (0)::numeric)),
    CONSTRAINT invoice_payment_reminders_recipient_length CHECK ((((length(recipient_email) >= 3) AND (length(recipient_email) <= 254)) AND (recipient_email = lower(recipient_email)))),
    CONSTRAINT invoice_payment_reminders_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_payment_reminders_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 256)))
);


--
-- Name: invoice_share_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_share_links (
    id text NOT NULL,
    token_hash text NOT NULL,
    business_id text NOT NULL,
    document_id text NOT NULL,
    snapshot_version integer NOT NULL,
    render_document_sha256 text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by_user_id text,
    first_viewed_at timestamp with time zone,
    last_viewed_at timestamp with time zone,
    view_count integer DEFAULT 0 NOT NULL,
    last_downloaded_at timestamp with time zone,
    download_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT invoice_share_links_business_id_check CHECK (((length(business_id) >= 1) AND (length(business_id) <= 128))),
    CONSTRAINT invoice_share_links_check CHECK (((expires_at > created_at) AND (expires_at <= (created_at + '91 days'::interval)))),
    CONSTRAINT invoice_share_links_check1 CHECK (((revoked_at IS NULL) = (revoked_by_user_id IS NULL))),
    CONSTRAINT invoice_share_links_check2 CHECK (((view_count = 0) = (first_viewed_at IS NULL))),
    CONSTRAINT invoice_share_links_check3 CHECK (((first_viewed_at IS NULL) = (last_viewed_at IS NULL))),
    CONSTRAINT invoice_share_links_check4 CHECK (((download_count = 0) = (last_downloaded_at IS NULL))),
    CONSTRAINT invoice_share_links_download_count_check CHECK ((download_count >= 0)),
    CONSTRAINT invoice_share_links_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT invoice_share_links_idempotency_key_check CHECK (((length(idempotency_key) >= 1) AND (length(idempotency_key) <= 80))),
    CONSTRAINT invoice_share_links_render_document_sha256_check CHECK ((render_document_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_share_links_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_share_links_snapshot_version_check CHECK ((snapshot_version >= 0)),
    CONSTRAINT invoice_share_links_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_share_links_view_count_check CHECK ((view_count >= 0))
);


--
-- Name: journal_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journal_lines (
    id text NOT NULL,
    journal_id text NOT NULL,
    line_no integer NOT NULL,
    account_id text NOT NULL,
    party_id text,
    debit_amount numeric(20,2) DEFAULT 0 NOT NULL,
    credit_amount numeric(20,2) DEFAULT 0 NOT NULL,
    memo text DEFAULT ''::text NOT NULL,
    CONSTRAINT journal_lines_check CHECK ((((debit_amount > (0)::numeric) AND (credit_amount = (0)::numeric)) OR ((credit_amount > (0)::numeric) AND (debit_amount = (0)::numeric)))),
    CONSTRAINT journal_lines_credit_amount_check CHECK ((credit_amount >= (0)::numeric)),
    CONSTRAINT journal_lines_debit_amount_check CHECK ((debit_amount >= (0)::numeric)),
    CONSTRAINT journal_lines_line_no_check CHECK ((line_no > 0))
);


--
-- Name: journals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.journals (
    id text NOT NULL,
    document_id text NOT NULL,
    period_id text NOT NULL,
    source text NOT NULL,
    memo text DEFAULT ''::text NOT NULL,
    reversal_of_journal_id text,
    posted_at timestamp with time zone NOT NULL,
    posted_by_user_id text NOT NULL,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    CONSTRAINT journals_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: kitchen_ticket_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kitchen_ticket_lines (
    ticket_id text NOT NULL,
    "position" integer NOT NULL,
    client_line_id text,
    variant_id text,
    label text NOT NULL,
    local_label text,
    options text DEFAULT ''::text NOT NULL,
    options_key text DEFAULT ''::text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    added boolean DEFAULT false NOT NULL,
    note_changed boolean DEFAULT false NOT NULL,
    CONSTRAINT kitchen_ticket_lines_client_line_valid CHECK (((client_line_id IS NULL) OR ((length(client_line_id) >= 1) AND (length(client_line_id) <= 128)))),
    CONSTRAINT kitchen_ticket_lines_label_valid CHECK (((char_length(label) >= 1) AND (char_length(label) <= 300))),
    CONSTRAINT kitchen_ticket_lines_local_label_valid CHECK (((local_label IS NULL) OR ((char_length(local_label) >= 1) AND (char_length(local_label) <= 200)))),
    CONSTRAINT kitchen_ticket_lines_note_valid CHECK ((char_length(note) <= 500)),
    CONSTRAINT kitchen_ticket_lines_options_key_valid CHECK ((char_length(options_key) <= 4000)),
    CONSTRAINT kitchen_ticket_lines_options_valid CHECK ((char_length(options) <= 1000)),
    CONSTRAINT kitchen_ticket_lines_position_valid CHECK (("position" >= 0)),
    CONSTRAINT kitchen_ticket_lines_quantity_valid CHECK (((quantity = (0)::numeric) = note_changed))
);


--
-- Name: kitchen_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kitchen_tickets (
    id text NOT NULL,
    held_cart_id text,
    held_cart_version integer,
    document_id text,
    station text NOT NULL,
    order_number integer,
    order_type text,
    table_label text,
    guests integer,
    customer_name text,
    status text DEFAULT 'new'::text NOT NULL,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    ready_by_user_id text,
    ready_at timestamp with time zone,
    done_by_user_id text,
    done_at timestamp with time zone,
    CONSTRAINT kitchen_tickets_customer_name_valid CHECK (((customer_name IS NULL) OR ((char_length(customer_name) >= 1) AND (char_length(customer_name) <= 200)))),
    CONSTRAINT kitchen_tickets_done_facts CHECK ((((done_at IS NULL) = (done_by_user_id IS NULL)) AND ((status = 'done'::text) = (done_at IS NOT NULL)))),
    CONSTRAINT kitchen_tickets_guests_valid CHECK (((guests IS NULL) OR ((guests >= 1) AND (guests <= 99)))),
    CONSTRAINT kitchen_tickets_held_version_positive CHECK (((held_cart_version IS NULL) OR (held_cart_version > 0))),
    CONSTRAINT kitchen_tickets_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT kitchen_tickets_order_number_positive CHECK (((order_number IS NULL) OR (order_number > 0))),
    CONSTRAINT kitchen_tickets_order_type_valid CHECK (((order_type IS NULL) OR (order_type = ANY (ARRAY['dine_in'::text, 'takeaway'::text, 'delivery'::text])))),
    CONSTRAINT kitchen_tickets_ready_facts CHECK ((((ready_at IS NULL) = (ready_by_user_id IS NULL)) AND ((status = 'new'::text) = ((ready_at IS NULL) AND (done_at IS NULL))))),
    CONSTRAINT kitchen_tickets_source CHECK ((((held_cart_id IS NOT NULL) AND (held_cart_version IS NOT NULL) AND (document_id IS NULL)) OR ((document_id IS NOT NULL) AND (held_cart_version IS NULL)))),
    CONSTRAINT kitchen_tickets_station_valid CHECK ((station = ANY (ARRAY['kitchen'::text, 'bar'::text, 'counter'::text]))),
    CONSTRAINT kitchen_tickets_status_valid CHECK ((status = ANY (ARRAY['new'::text, 'ready'::text, 'done'::text]))),
    CONSTRAINT kitchen_tickets_table_label_valid CHECK (((table_label IS NULL) OR (((char_length(table_label) >= 1) AND (char_length(table_label) <= 40)) AND (table_label = btrim(table_label)))))
);


--
-- Name: label_printer_rolls; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.label_printer_rolls (
    printer_id text NOT NULL,
    width_mm numeric(5,2) NOT NULL,
    height_mm numeric(5,2) NOT NULL,
    gap_mm numeric(5,2) NOT NULL,
    across smallint DEFAULT 1 NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT label_printer_rolls_across_valid CHECK (((across >= 1) AND (across <= 4))),
    CONSTRAINT label_printer_rolls_gap_valid CHECK (((gap_mm >= (0)::numeric) AND (gap_mm <= (20)::numeric))),
    CONSTRAINT label_printer_rolls_height_valid CHECK (((height_mm >= (10)::numeric) AND (height_mm <= (150)::numeric))),
    CONSTRAINT label_printer_rolls_position_valid CHECK ((("position" >= 0) AND ("position" <= 19))),
    CONSTRAINT label_printer_rolls_row_fits CHECK ((((width_mm * (across)::numeric) + (gap_mm * ((across - 1))::numeric)) <= (120)::numeric)),
    CONSTRAINT label_printer_rolls_width_valid CHECK (((width_mm >= (15)::numeric) AND (width_mm <= (120)::numeric)))
);


--
-- Name: label_printers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.label_printers (
    id text NOT NULL,
    brand text NOT NULL,
    model text,
    print_width_mm numeric(5,2),
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text NOT NULL,
    updated_by_user_id text NOT NULL,
    idempotency_key text,
    request_hash text,
    CONSTRAINT label_printers_brand_valid CHECK (((brand = btrim(brand)) AND ((char_length(brand) >= 1) AND (char_length(brand) <= 60)))),
    CONSTRAINT label_printers_idempotency_facts CHECK (((idempotency_key IS NULL) = (request_hash IS NULL))),
    CONSTRAINT label_printers_idempotency_key_length CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT label_printers_model_valid CHECK (((model IS NULL) OR ((model = btrim(model)) AND ((char_length(model) >= 1) AND (char_length(model) <= 80))))),
    CONSTRAINT label_printers_version_valid CHECK ((version >= 1)),
    CONSTRAINT label_printers_width_valid CHECK (((print_width_mm IS NULL) OR ((print_width_mm >= (20)::numeric) AND (print_width_mm <= (120)::numeric))))
);


--
-- Name: login_throttle; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_throttle (
    throttle_key text NOT NULL,
    failure_count integer NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    blocked_until timestamp with time zone
);


--
-- Name: option_choices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.option_choices (
    id text NOT NULL,
    group_id text NOT NULL,
    name text NOT NULL,
    price numeric(20,2) DEFAULT 0 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ingredient_variant_id text,
    ingredient_quantity numeric(20,4),
    CONSTRAINT option_choices_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT option_choices_ingredient_valid CHECK ((((ingredient_variant_id IS NULL) AND (ingredient_quantity IS NULL)) OR ((ingredient_variant_id IS NOT NULL) AND (ingredient_quantity > (0)::numeric) AND (ingredient_quantity <= (1000000)::numeric)))),
    CONSTRAINT option_choices_name_valid CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (name = btrim(name)))),
    CONSTRAINT option_choices_price_valid CHECK ((price >= (0)::numeric)),
    CONSTRAINT option_choices_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: option_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.option_groups (
    id text NOT NULL,
    name text NOT NULL,
    min_choices integer DEFAULT 0 NOT NULL,
    max_choices integer DEFAULT 1 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT option_groups_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT option_groups_max_valid CHECK (((max_choices >= 1) AND (max_choices <= 20))),
    CONSTRAINT option_groups_min_valid CHECK (((min_choices >= 0) AND (min_choices <= 20))),
    CONSTRAINT option_groups_min_within_max CHECK ((min_choices <= max_choices)),
    CONSTRAINT option_groups_name_valid CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (name = btrim(name)))),
    CONSTRAINT option_groups_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: parties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.parties (
    id text NOT NULL,
    display_name text NOT NULL,
    is_customer boolean DEFAULT false NOT NULL,
    is_supplier boolean DEFAULT false NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    customer_group_id text,
    customer_payment_terms_days integer,
    supplier_payment_terms_days integer,
    customer_credit_limit numeric(20,2),
    phone text DEFAULT ''::text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    source_context text DEFAULT 'directory'::text NOT NULL,
    legal_name text,
    address text,
    contact_name text,
    entity_type text,
    contact_email text,
    contact_role text,
    contact_phone text,
    map_url text,
    extra_phones text[],
    extra_emails text[],
    contact_extra_phones text[],
    contact_extra_emails text[],
    CONSTRAINT parties_address_length CHECK (((address IS NULL) OR (((char_length(address) >= 1) AND (char_length(address) <= 2000)) AND (btrim(address) <> ''::text)))),
    CONSTRAINT parties_check CHECK ((is_customer OR is_supplier)),
    CONSTRAINT parties_contact_email_length CHECK (((contact_email IS NULL) OR (((octet_length(contact_email) >= 1) AND (octet_length(contact_email) <= 254)) AND (btrim(contact_email) <> ''::text)))),
    CONSTRAINT parties_contact_extra_emails_format CHECK (((contact_extra_emails IS NULL) OR public.party_email_list_valid(contact_extra_emails))),
    CONSTRAINT parties_contact_extra_phones_format CHECK (((contact_extra_phones IS NULL) OR public.party_phone_list_valid(contact_extra_phones))),
    CONSTRAINT parties_contact_name_length CHECK (((contact_name IS NULL) OR (((char_length(contact_name) >= 1) AND (char_length(contact_name) <= 200)) AND (btrim(contact_name) <> ''::text)))),
    CONSTRAINT parties_contact_phone_format CHECK (((contact_phone IS NULL) OR (((char_length(contact_phone) >= 1) AND (char_length(contact_phone) <= 32)) AND (contact_phone ~ '^[0-9+() .-]+$'::text)))),
    CONSTRAINT parties_contact_role_length CHECK (((contact_role IS NULL) OR (((char_length(contact_role) >= 1) AND (char_length(contact_role) <= 200)) AND (btrim(contact_role) <> ''::text)))),
    CONSTRAINT parties_customer_credit_limit_check CHECK (((customer_credit_limit IS NULL) OR (customer_credit_limit >= (0)::numeric))),
    CONSTRAINT parties_customer_payment_terms_days_check CHECK (((customer_payment_terms_days >= 0) AND (customer_payment_terms_days <= 3650))),
    CONSTRAINT parties_entity_type_valid CHECK ((entity_type = ANY (ARRAY['person'::text, 'company'::text]))),
    CONSTRAINT parties_extra_emails_format CHECK (((extra_emails IS NULL) OR public.party_email_list_valid(extra_emails))),
    CONSTRAINT parties_extra_phones_format CHECK (((extra_phones IS NULL) OR public.party_phone_list_valid(extra_phones))),
    CONSTRAINT parties_legal_name_length CHECK (((legal_name IS NULL) OR (((char_length(legal_name) >= 1) AND (char_length(legal_name) <= 200)) AND (btrim(legal_name) <> ''::text)))),
    CONSTRAINT parties_map_url_format CHECK (((map_url IS NULL) OR (((char_length(map_url) >= 9) AND (char_length(map_url) <= 2000)) AND (map_url ~ '^https://[^[:space:][:cntrl:]]+$'::text)))),
    CONSTRAINT parties_source_context_check CHECK ((source_context = ANY (ARRAY['directory'::text, 'sale'::text, 'purchase'::text, 'trade_in'::text, 'import'::text]))),
    CONSTRAINT parties_supplier_payment_terms_days_check CHECK (((supplier_payment_terms_days >= 0) AND (supplier_payment_terms_days <= 3650)))
);


--
-- Name: party_avatars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_avatars (
    party_id text NOT NULL,
    bytes bytea NOT NULL,
    mime text NOT NULL,
    sha256 text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text NOT NULL,
    CONSTRAINT party_avatars_mime_valid CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/webp'::text, 'image/jpeg'::text]))),
    CONSTRAINT party_avatars_sha256_valid CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT party_avatars_size_valid CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 131072)))
);


--
-- Name: party_import_commits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_import_commits (
    actor_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT party_import_commits_idempotency_key_check CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))
);


--
-- Name: party_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.party_notes (
    id text NOT NULL,
    party_id text NOT NULL,
    body text NOT NULL,
    follow_up_on date,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    done_by_user_id text,
    done_at timestamp with time zone,
    removed_by_user_id text,
    removed_at timestamp with time zone,
    edited_by_user_id text,
    edited_at timestamp with time zone,
    idempotency_key text,
    request_hash text,
    CONSTRAINT party_notes_body_length CHECK ((((char_length(body) >= 1) AND (char_length(body) <= 2000)) AND (btrim(body) <> ''::text))),
    CONSTRAINT party_notes_done_facts CHECK (((done_at IS NULL) = (done_by_user_id IS NULL))),
    CONSTRAINT party_notes_done_needs_follow_up CHECK (((done_at IS NULL) OR (follow_up_on IS NOT NULL))),
    CONSTRAINT party_notes_edited_facts CHECK (((edited_at IS NULL) = (edited_by_user_id IS NULL))),
    CONSTRAINT party_notes_follow_up_range CHECK (((follow_up_on IS NULL) OR ((follow_up_on >= '2000-01-01'::date) AND (follow_up_on <= '2100-12-31'::date)))),
    CONSTRAINT party_notes_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT party_notes_idempotency_facts CHECK (((idempotency_key IS NULL) = (request_hash IS NULL))),
    CONSTRAINT party_notes_idempotency_key_length CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT party_notes_removed_facts CHECK (((removed_at IS NULL) = (removed_by_user_id IS NULL)))
);


--
-- Name: pos_held_carts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pos_held_carts (
    id text NOT NULL,
    status text NOT NULL,
    version integer NOT NULL,
    party_id text,
    content jsonb NOT NULL,
    line_count integer NOT NULL,
    estimated_gross numeric(20,2),
    created_by_user_id text NOT NULL,
    updated_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    consumed_document_id text,
    consumed_by_user_id text,
    consumed_at timestamp with time zone,
    discarded_by_user_id text,
    discarded_at timestamp with time zone,
    order_type text,
    table_label text,
    guests integer,
    order_number integer,
    order_business_date date,
    kitchen_sent_at timestamp with time zone,
    CONSTRAINT pos_held_carts_consumed_facts CHECK ((((status = 'consumed'::text) = (consumed_document_id IS NOT NULL)) AND ((consumed_document_id IS NULL) = (consumed_by_user_id IS NULL)) AND ((consumed_document_id IS NULL) = (consumed_at IS NULL)))),
    CONSTRAINT pos_held_carts_content_object CHECK (((jsonb_typeof(content) = 'object'::text) AND (octet_length((content)::text) <= 262144))),
    CONSTRAINT pos_held_carts_discarded_facts CHECK ((((status = 'discarded'::text) = (discarded_at IS NOT NULL)) AND ((discarded_at IS NULL) = (discarded_by_user_id IS NULL)))),
    CONSTRAINT pos_held_carts_estimated_gross_valid CHECK (((estimated_gross IS NULL) OR (estimated_gross >= (0)::numeric))),
    CONSTRAINT pos_held_carts_guests_valid CHECK (((guests IS NULL) OR ((guests >= 1) AND (guests <= 99)))),
    CONSTRAINT pos_held_carts_id_check CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT pos_held_carts_idempotency_key_length CHECK (((length(idempotency_key) >= 1) AND (length(idempotency_key) <= 80))),
    CONSTRAINT pos_held_carts_line_count_valid CHECK (((line_count >= 1) AND (line_count <= 200))),
    CONSTRAINT pos_held_carts_order_number_paired CHECK (((order_number IS NULL) = (order_business_date IS NULL))),
    CONSTRAINT pos_held_carts_order_number_positive CHECK (((order_number IS NULL) OR (order_number > 0))),
    CONSTRAINT pos_held_carts_order_type_valid CHECK (((order_type IS NULL) OR (order_type = ANY (ARRAY['dine_in'::text, 'takeaway'::text, 'delivery'::text])))),
    CONSTRAINT pos_held_carts_payload_hash_valid CHECK ((payload_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT pos_held_carts_status_valid CHECK ((status = ANY (ARRAY['open'::text, 'consumed'::text, 'discarded'::text]))),
    CONSTRAINT pos_held_carts_table_label_valid CHECK (((table_label IS NULL) OR (((char_length(table_label) >= 1) AND (char_length(table_label) <= 40)) AND (table_label = btrim(table_label))))),
    CONSTRAINT pos_held_carts_updated_after_created CHECK ((updated_at >= created_at)),
    CONSTRAINT pos_held_carts_version_positive CHECK ((version > 0))
);


--
-- Name: pos_quick_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pos_quick_keys (
    id text DEFAULT 'shop'::text NOT NULL,
    pages jsonb NOT NULL,
    version bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text NOT NULL,
    CONSTRAINT pos_quick_keys_one_layout CHECK ((id = 'shop'::text)),
    CONSTRAINT pos_quick_keys_pages_valid CHECK ((jsonb_typeof(pages) = 'array'::text)),
    CONSTRAINT pos_quick_keys_version_valid CHECK ((version >= 1))
);


--
-- Name: price_group_prices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.price_group_prices (
    id text NOT NULL,
    price_group_id text NOT NULL,
    variant_id text,
    service_id text,
    selling_price numeric(20,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT price_group_prices_check CHECK (((variant_id IS NOT NULL) <> (service_id IS NOT NULL))),
    CONSTRAINT price_group_prices_selling_price_check CHECK ((selling_price > (0)::numeric))
);


--
-- Name: price_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.price_groups (
    id text NOT NULL,
    name text NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT price_groups_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);


--
-- Name: product_images; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_images (
    id text NOT NULL,
    variant_id text NOT NULL,
    bytes bytea NOT NULL,
    mime text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT product_images_mime_check CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/webp'::text, 'image/jpeg'::text]))),
    CONSTRAINT product_images_position_check CHECK (("position" >= 0))
);


--
-- Name: product_option_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_option_groups (
    product_id text NOT NULL,
    group_id text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT product_option_groups_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: product_trims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_trims (
    id text NOT NULL,
    product_id text NOT NULL,
    name text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id text NOT NULL,
    name text NOT NULL,
    brand text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    category_id text,
    attributes jsonb DEFAULT '[]'::jsonb NOT NULL,
    brand_id text,
    local_name text,
    station text DEFAULT 'none'::text NOT NULL,
    sold_out boolean DEFAULT false NOT NULL,
    CONSTRAINT products_attributes_array CHECK ((jsonb_typeof(attributes) = 'array'::text)),
    CONSTRAINT products_local_name_valid CHECK (((local_name IS NULL) OR (((char_length(local_name) >= 1) AND (char_length(local_name) <= 200)) AND (local_name = btrim(local_name))))),
    CONSTRAINT products_station_valid CHECK ((station = ANY (ARRAY['none'::text, 'bar'::text, 'kitchen'::text, 'counter'::text])))
);


--
-- Name: promotion_category_eligibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotion_category_eligibilities (
    promotion_id text NOT NULL,
    category_id text NOT NULL
);


--
-- Name: promotion_customer_group_eligibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotion_customer_group_eligibilities (
    promotion_id text NOT NULL,
    customer_group_id text CONSTRAINT promotion_customer_group_eligibiliti_customer_group_id_not_null NOT NULL
);


--
-- Name: promotion_item_eligibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotion_item_eligibilities (
    promotion_id text NOT NULL,
    item_kind text NOT NULL,
    item_id text NOT NULL,
    CONSTRAINT promotion_item_eligibilities_item_kind_check CHECK ((item_kind = ANY (ARRAY['variant'::text, 'service'::text])))
);


--
-- Name: promotions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.promotions (
    id text NOT NULL,
    name text NOT NULL,
    discount_kind text NOT NULL,
    discount_value numeric(20,2) NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT promotions_check CHECK ((ends_at > starts_at)),
    CONSTRAINT promotions_check1 CHECK (((discount_kind <> 'percentage'::text) OR (discount_value <= (100)::numeric))),
    CONSTRAINT promotions_discount_kind_check CHECK ((discount_kind = ANY (ARRAY['percentage'::text, 'fixed_qar'::text]))),
    CONSTRAINT promotions_discount_value_check CHECK ((discount_value > (0)::numeric)),
    CONSTRAINT promotions_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);


--
-- Name: purchase_order_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_order_lines (
    id text NOT NULL,
    purchase_order_id text NOT NULL,
    line_no integer NOT NULL,
    variant_id text NOT NULL,
    product_name_snapshot text NOT NULL,
    variant_name_snapshot text NOT NULL,
    sku_snapshot text NOT NULL,
    tracking_mode_snapshot text NOT NULL,
    base_unit_symbol_snapshot text,
    quantity numeric(20,4) NOT NULL,
    unit_cost numeric(20,2) NOT NULL,
    line_amount numeric(20,2) NOT NULL,
    required_identifier_kind_snapshot text,
    base_unit_id_snapshot text,
    pack_version_id_snapshot text,
    pack_key_snapshot text,
    pack_version_snapshot integer,
    pack_name_snapshot text,
    pack_symbol_snapshot text,
    stock_numerator_snapshot bigint,
    stock_denominator_snapshot bigint,
    transaction_quantity_snapshot numeric(20,4),
    transaction_unit_cost_snapshot numeric(20,2),
    stock_precision_class_snapshot text,
    CONSTRAINT purchase_order_line_pack_snapshot_complete CHECK ((((pack_version_id_snapshot IS NULL) AND (pack_key_snapshot IS NULL) AND (pack_version_snapshot IS NULL) AND (pack_name_snapshot IS NULL) AND (pack_symbol_snapshot IS NULL) AND (stock_numerator_snapshot IS NULL) AND (stock_denominator_snapshot IS NULL) AND (transaction_quantity_snapshot IS NULL) AND (transaction_unit_cost_snapshot IS NULL)) OR ((pack_version_id_snapshot IS NOT NULL) AND (pack_key_snapshot IS NOT NULL) AND (pack_version_snapshot IS NOT NULL) AND (pack_name_snapshot IS NOT NULL) AND (pack_symbol_snapshot IS NOT NULL) AND (stock_numerator_snapshot > 0) AND (stock_denominator_snapshot > 0) AND (transaction_quantity_snapshot > (0)::numeric) AND (transaction_unit_cost_snapshot >= (0)::numeric)))),
    CONSTRAINT purchase_order_lines_check CHECK (((tracking_mode_snapshot <> 'serialized'::text) OR (quantity = trunc(quantity)))),
    CONSTRAINT purchase_order_lines_line_amount_check CHECK ((line_amount > (0)::numeric)),
    CONSTRAINT purchase_order_lines_line_no_check CHECK ((line_no > 0)),
    CONSTRAINT purchase_order_lines_quantity_check CHECK (((quantity > (0)::numeric) AND (scale(quantity) <= 4))),
    CONSTRAINT purchase_order_lines_required_identifier_kind_snapshot_check CHECK ((required_identifier_kind_snapshot = ANY (ARRAY['imei'::text, 'serial'::text]))),
    CONSTRAINT purchase_order_lines_stock_precision_class_snapshot_check CHECK ((stock_precision_class_snapshot = ANY (ARRAY['whole'::text, 'measured'::text]))),
    CONSTRAINT purchase_order_lines_tracking_mode_snapshot_check CHECK ((tracking_mode_snapshot = ANY (ARRAY['serialized'::text, 'quantity'::text]))),
    CONSTRAINT purchase_order_lines_unit_cost_check CHECK ((unit_cost > (0)::numeric))
);


--
-- Name: purchase_order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_order_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: purchase_order_receipt_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_order_receipt_lines (
    id text NOT NULL,
    receipt_id text NOT NULL,
    purchase_order_line_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    line_amount numeric(20,2),
    CONSTRAINT purchase_order_receipt_lines_quantity_check CHECK (((quantity > (0)::numeric) AND (scale(quantity) <= 4)))
);


--
-- Name: purchase_order_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_order_receipts (
    id text NOT NULL,
    purchase_order_id text NOT NULL,
    purchase_document_id text NOT NULL,
    created_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_orders (
    id text NOT NULL,
    order_number text NOT NULL,
    supplier_id text NOT NULL,
    status text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    memo text DEFAULT ''::text NOT NULL,
    created_by_user_id text NOT NULL,
    confirmed_by_user_id text,
    cancelled_by_user_id text,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    confirmed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    supplier_reference text DEFAULT ''::text NOT NULL,
    CONSTRAINT purchase_orders_check CHECK (((status = 'draft'::text) = ((confirmed_at IS NULL) AND (cancelled_at IS NULL)))),
    CONSTRAINT purchase_orders_check1 CHECK ((((status = 'confirmed'::text) = ((confirmed_at IS NOT NULL) AND (cancelled_at IS NULL))) OR (status <> 'confirmed'::text))),
    CONSTRAINT purchase_orders_check2 CHECK ((((status = 'cancelled'::text) = (cancelled_at IS NOT NULL)) OR (status <> 'cancelled'::text))),
    CONSTRAINT purchase_orders_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'confirmed'::text, 'cancelled'::text]))),
    CONSTRAINT purchase_orders_supplier_reference_check CHECK ((length(btrim(supplier_reference)) <= 200)),
    CONSTRAINT purchase_orders_version_check CHECK ((version > 0))
);


--
-- Name: quote_approval_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quote_approval_receipts (
    id text NOT NULL,
    business_id text NOT NULL,
    work_item_id text NOT NULL,
    revision_id text NOT NULL,
    snapshot_hash text NOT NULL,
    actor_kind text NOT NULL,
    actor_user_id text,
    grant_id text,
    evidence jsonb NOT NULL,
    receipt jsonb NOT NULL,
    accepted_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT quote_approval_receipts_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['staff'::text, 'customer_recipient'::text]))),
    CONSTRAINT quote_approval_receipts_check CHECK ((((actor_kind = 'staff'::text) AND (actor_user_id IS NOT NULL) AND (grant_id IS NULL)) OR ((actor_kind = 'customer_recipient'::text) AND (actor_user_id IS NULL) AND (grant_id IS NOT NULL)))),
    CONSTRAINT quote_approval_receipts_evidence_check CHECK ((jsonb_typeof(evidence) = 'object'::text)),
    CONSTRAINT quote_approval_receipts_receipt_check CHECK ((jsonb_typeof(receipt) = 'object'::text))
);


--
-- Name: quote_decline_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quote_decline_receipts (
    id text NOT NULL,
    business_id text NOT NULL,
    work_item_id text NOT NULL,
    revision_id text NOT NULL,
    snapshot_hash text NOT NULL,
    actor_kind text NOT NULL,
    grant_id text NOT NULL,
    recipient_email text NOT NULL,
    reason text,
    evidence jsonb NOT NULL,
    receipt jsonb NOT NULL,
    declined_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT quote_decline_receipts_actor_kind_valid CHECK ((actor_kind = 'customer_recipient'::text)),
    CONSTRAINT quote_decline_receipts_evidence_check CHECK ((jsonb_typeof(evidence) = 'object'::text)),
    CONSTRAINT quote_decline_receipts_reason_length CHECK (((reason IS NULL) OR (((char_length(reason) >= 1) AND (char_length(reason) <= 1000)) AND (btrim(reason) <> ''::text)))),
    CONSTRAINT quote_decline_receipts_receipt_check CHECK ((jsonb_typeof(receipt) = 'object'::text)),
    CONSTRAINT quote_decline_receipts_recipient_length CHECK (((length(recipient_email) >= 3) AND (length(recipient_email) <= 254)))
);


--
-- Name: quote_mutation_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quote_mutation_requests (
    actor_kind text NOT NULL,
    actor_key text NOT NULL,
    request_key text NOT NULL,
    request_hash text NOT NULL,
    operation text NOT NULL,
    work_item_id text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT quote_mutation_requests_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['staff'::text, 'customer_recipient'::text]))),
    CONSTRAINT quote_mutation_requests_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT quote_mutation_requests_request_key_check CHECK (((length(request_key) >= 1) AND (length(request_key) <= 80))),
    CONSTRAINT quote_mutation_requests_result_check CHECK ((jsonb_typeof(result) = 'object'::text))
);


--
-- Name: quote_resource_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quote_resource_grants (
    id text NOT NULL,
    token_hash text NOT NULL,
    business_id text NOT NULL,
    work_item_id text NOT NULL,
    revision_id text NOT NULL,
    snapshot_hash text NOT NULL,
    recipient_email text,
    scope text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    revoked_at timestamp with time zone,
    revocation_reason text,
    channel text NOT NULL,
    CONSTRAINT quote_resource_grants_channel_binding_check CHECK ((((channel = 'email'::text) AND (recipient_email IS NOT NULL)) OR ((channel <> 'email'::text) AND (scope = 'view'::text) AND (recipient_email IS NULL)))),
    CONSTRAINT quote_resource_grants_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'whatsapp'::text, 'link'::text]))),
    CONSTRAINT quote_resource_grants_check CHECK (((revoked_at IS NULL) = (revocation_reason IS NULL))),
    CONSTRAINT quote_resource_grants_check1 CHECK ((expires_at > created_at)),
    CONSTRAINT quote_resource_grants_recipient_email_check CHECK (((length(recipient_email) >= 3) AND (length(recipient_email) <= 254))),
    CONSTRAINT quote_resource_grants_scope_check CHECK ((scope = ANY (ARRAY['view'::text, 'approve'::text]))),
    CONSTRAINT quote_resource_grants_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: quote_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quote_revisions (
    id text NOT NULL,
    work_item_id text NOT NULL,
    business_id text NOT NULL,
    revision_number integer NOT NULL,
    issued_work_version integer NOT NULL,
    snapshot_hash text NOT NULL,
    public_snapshot jsonb NOT NULL,
    state text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    issued_by_user_id text NOT NULL,
    issued_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT quote_revisions_business_id_check CHECK (((length(business_id) >= 1) AND (length(business_id) <= 128))),
    CONSTRAINT quote_revisions_check CHECK ((expires_at > issued_at)),
    CONSTRAINT quote_revisions_issued_work_version_check CHECK ((issued_work_version > 0)),
    CONSTRAINT quote_revisions_public_snapshot_check CHECK ((jsonb_typeof(public_snapshot) = 'object'::text)),
    CONSTRAINT quote_revisions_revision_number_check CHECK ((revision_number > 0)),
    CONSTRAINT quote_revisions_snapshot_hash_check CHECK ((snapshot_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT quote_revisions_state_valid CHECK ((state = ANY (ARRAY['pending'::text, 'accepted'::text, 'superseded'::text, 'cancelled'::text, 'declined'::text])))
);


--
-- Name: recipe_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_lines (
    id text NOT NULL,
    variant_id text NOT NULL,
    ingredient_variant_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recipe_lines_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT recipe_lines_not_itself CHECK ((variant_id <> ingredient_variant_id)),
    CONSTRAINT recipe_lines_quantity_valid CHECK (((quantity > (0)::numeric) AND (quantity <= (1000000)::numeric))),
    CONSTRAINT recipe_lines_sort_order_valid CHECK ((sort_order >= 0))
);


--
-- Name: record_stamps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.record_stamps (
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    created_by_user_id text,
    edited_at timestamp with time zone NOT NULL,
    edited_by_user_id text,
    CONSTRAINT record_stamps_check CHECK ((edited_at >= created_at)),
    CONSTRAINT record_stamps_entity_type_check CHECK ((entity_type = ANY (ARRAY['party'::text, 'product'::text, 'variant'::text, 'service'::text, 'brand'::text, 'catalog_category'::text, 'device'::text, 'document'::text, 'sales_work_item'::text, 'purchase_order'::text])))
);


--
-- Name: recorded_settlements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recorded_settlements (
    id text NOT NULL,
    document_id text,
    method text NOT NULL,
    amount numeric(20,2) NOT NULL,
    terminal_reference text,
    memo text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    cash_session_id text,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    CONSTRAINT recorded_settlements_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT recorded_settlements_method_check CHECK ((method = ANY (ARRAY['cash'::text, 'card_terminal'::text, 'bank_transfer'::text, 'on_account'::text]))),
    CONSTRAINT recorded_settlements_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: sale_credit_note_commands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_credit_note_commands (
    actor_user_id text NOT NULL,
    operation text NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    credit_note_id text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sale_credit_note_commands_idempotency_key_check CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 80))),
    CONSTRAINT sale_credit_note_commands_operation_check CHECK ((operation = ANY (ARRAY['create'::text, 'issue'::text, 'cancel'::text]))),
    CONSTRAINT sale_credit_note_commands_request_hash_check CHECK ((char_length(request_hash) = 64))
);


--
-- Name: sale_credit_note_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_credit_note_lines (
    credit_note_id text NOT NULL,
    original_line_no integer NOT NULL,
    amount numeric(20,2) NOT NULL,
    original_net_amount numeric(20,2) NOT NULL,
    line_snapshot jsonb NOT NULL,
    CONSTRAINT sale_credit_note_lines_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT sale_credit_note_lines_check CHECK ((amount <= original_net_amount)),
    CONSTRAINT sale_credit_note_lines_original_line_no_check CHECK ((original_line_no > 0)),
    CONSTRAINT sale_credit_note_lines_original_net_amount_check CHECK ((original_net_amount > (0)::numeric))
);


--
-- Name: sale_credit_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_credit_notes (
    id text NOT NULL,
    original_sale_id text NOT NULL,
    party_id text NOT NULL,
    period_id text NOT NULL,
    disposition text NOT NULL,
    reason text NOT NULL,
    amount numeric(20,2) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    issued_document_id text,
    created_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sale_credit_notes_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT sale_credit_notes_check CHECK (((status = 'issued'::text) = (issued_document_id IS NOT NULL))),
    CONSTRAINT sale_credit_notes_disposition_check CHECK ((disposition = ANY (ARRAY['reduce_receivable'::text, 'customer_credit'::text]))),
    CONSTRAINT sale_credit_notes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT sale_credit_notes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'cancelled'::text]))),
    CONSTRAINT sale_credit_notes_version_check CHECK ((version > 0))
);


--
-- Name: sales_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_channels (
    id text NOT NULL,
    name text NOT NULL,
    commission_percent numeric(5,2) DEFAULT 0 NOT NULL,
    customer_id text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT sales_channels_commission_valid CHECK (((commission_percent >= (0)::numeric) AND (commission_percent <= (100)::numeric))),
    CONSTRAINT sales_channels_id_valid CHECK (((length(id) >= 1) AND (length(id) <= 128))),
    CONSTRAINT sales_channels_name_valid CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (name = btrim(name))))
);


--
-- Name: sales_order_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_order_reservations (
    id text NOT NULL,
    work_item_id text NOT NULL,
    work_line_id text NOT NULL,
    variant_id text,
    device_id text,
    location_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone,
    created_by_user_id text NOT NULL,
    released_by_user_id text,
    release_reason text DEFAULT ''::text NOT NULL,
    released_at timestamp with time zone,
    consumed_fulfillment_id text,
    consumed_at timestamp with time zone,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sales_order_reservations_check CHECK ((((device_id IS NOT NULL) AND (variant_id IS NOT NULL) AND (quantity = (1)::numeric)) OR ((device_id IS NULL) AND (variant_id IS NOT NULL)))),
    CONSTRAINT sales_order_reservations_check1 CHECK (((status <> 'active'::text) OR (released_at IS NULL))),
    CONSTRAINT sales_order_reservations_check2 CHECK (((status = ANY (ARRAY['released'::text, 'expired'::text])) OR (released_by_user_id IS NULL) OR (status = 'released'::text))),
    CONSTRAINT sales_order_reservations_quantity_check CHECK (((quantity > (0)::numeric) AND (scale(quantity) <= 4))),
    CONSTRAINT sales_order_reservations_status_check CHECK ((status = ANY (ARRAY['active'::text, 'consumed'::text, 'released'::text, 'expired'::text])))
);


--
-- Name: sales_work_fulfillment_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_work_fulfillment_lines (
    id text NOT NULL,
    fulfillment_id text NOT NULL,
    work_line_id text NOT NULL,
    quantity numeric(20,4) NOT NULL,
    line_amount numeric(20,2),
    net_entitlement numeric(20,2),
    CONSTRAINT sales_work_fulfillment_lines_check CHECK (((net_entitlement >= (0)::numeric) AND (net_entitlement <= line_amount))),
    CONSTRAINT sales_work_fulfillment_lines_line_amount_check CHECK ((line_amount >= (0)::numeric)),
    CONSTRAINT sales_work_fulfillment_lines_quantity_check CHECK (((quantity > (0)::numeric) AND (scale(quantity) <= 4)))
);


--
-- Name: sales_work_fulfillments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_work_fulfillments (
    id text NOT NULL,
    work_item_id text NOT NULL,
    sale_document_id text NOT NULL,
    created_by_user_id text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sales_work_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_work_items (
    id text NOT NULL,
    work_number text NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    party_id text,
    memo text DEFAULT ''::text NOT NULL,
    warranty_policy_id text,
    created_by_user_id text NOT NULL,
    issued_by_user_id text,
    accepted_by_user_id text,
    cancelled_by_user_id text,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    issued_at timestamp with time zone,
    accepted_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    quote_revision_id text,
    valid_until date,
    terms text,
    customer_reference text,
    CONSTRAINT sales_work_items_check CHECK (((kind <> 'held_cart'::text) OR (status = ANY (ARRAY['draft'::text, 'cancelled'::text])))),
    CONSTRAINT sales_work_items_check1 CHECK (((status <> 'issued'::text) OR (kind = 'quotation'::text))),
    CONSTRAINT sales_work_items_check2 CHECK (((status <> ALL (ARRAY['accepted'::text, 'partially_fulfilled'::text, 'fulfilled'::text])) OR (kind = 'sales_order'::text))),
    CONSTRAINT sales_work_items_customer_reference_length CHECK (((customer_reference IS NULL) OR (char_length(customer_reference) <= 200))),
    CONSTRAINT sales_work_items_kind_check CHECK ((kind = ANY (ARRAY['held_cart'::text, 'quotation'::text, 'sales_order'::text]))),
    CONSTRAINT sales_work_items_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'accepted'::text, 'partially_fulfilled'::text, 'fulfilled'::text, 'cancelled'::text]))),
    CONSTRAINT sales_work_items_terms_length CHECK (((terms IS NULL) OR (char_length(terms) <= 4000))),
    CONSTRAINT sales_work_items_version_check CHECK ((version > 0))
);


--
-- Name: sales_work_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_work_lines (
    id text NOT NULL,
    work_item_id text NOT NULL,
    line_no integer NOT NULL,
    kind text NOT NULL,
    device_id text,
    variant_id text,
    service_id text,
    quantity numeric(20,4) NOT NULL,
    unit_price numeric(20,2) NOT NULL,
    product_name_snapshot text,
    item_name_snapshot text NOT NULL,
    sku_snapshot text,
    tracking_mode_snapshot text,
    required_identifier_kind_snapshot text,
    base_unit_id_snapshot text,
    base_unit_symbol_snapshot text,
    identity_snapshot jsonb NOT NULL,
    pricing_snapshot jsonb NOT NULL,
    line_amount numeric(20,2),
    net_entitlement numeric(20,2),
    CONSTRAINT sales_work_lines_check CHECK ((((kind = 'device'::text) AND (device_id IS NOT NULL) AND (variant_id IS NOT NULL) AND (service_id IS NULL) AND (quantity = (1)::numeric)) OR ((kind = 'accessory'::text) AND (device_id IS NULL) AND (variant_id IS NOT NULL) AND (service_id IS NULL)) OR ((kind = 'service'::text) AND (device_id IS NULL) AND (variant_id IS NULL) AND (service_id IS NOT NULL)))),
    CONSTRAINT sales_work_lines_check1 CHECK (((net_entitlement >= (0)::numeric) AND (net_entitlement <= line_amount))),
    CONSTRAINT sales_work_lines_kind_check CHECK ((kind = ANY (ARRAY['device'::text, 'accessory'::text, 'service'::text]))),
    CONSTRAINT sales_work_lines_line_amount_check CHECK ((line_amount > (0)::numeric)),
    CONSTRAINT sales_work_lines_line_no_check CHECK ((line_no > 0)),
    CONSTRAINT sales_work_lines_quantity_check CHECK (((quantity > (0)::numeric) AND (scale(quantity) <= 4))),
    CONSTRAINT sales_work_lines_unit_price_check CHECK ((unit_price > (0)::numeric))
);


--
-- Name: sales_work_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_work_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: service_order_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_order_counters (
    business_date date NOT NULL,
    last_number integer NOT NULL,
    CONSTRAINT service_order_counters_positive CHECK ((last_number > 0))
);


--
-- Name: services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.services (
    id text NOT NULL,
    name text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    base_selling_price numeric(20,2),
    CONSTRAINT services_base_selling_price_check CHECK (((base_selling_price IS NULL) OR (base_selling_price > (0)::numeric)))
);


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    id text NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    user_agent text,
    CONSTRAINT sessions_user_agent_valid CHECK (((user_agent IS NULL) OR (((char_length(user_agent) >= 1) AND (char_length(user_agent) <= 512)) AND (user_agent !~ '[[:cntrl:]]'::text))))
);


--
-- Name: shop_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shop_settings (
    id smallint NOT NULL,
    shop_name text DEFAULT 'Khanect shop'::text NOT NULL,
    base_currency text DEFAULT 'QAR'::text NOT NULL,
    money_scale smallint DEFAULT 2 NOT NULL,
    rounding_mode text DEFAULT 'half_up_away'::text NOT NULL,
    tax_treatment text DEFAULT 'not_configured'::text NOT NULL,
    tax_configured boolean DEFAULT false NOT NULL,
    tax_applied boolean DEFAULT false NOT NULL,
    compliance_certified boolean DEFAULT false NOT NULL,
    not_legal_guidance boolean DEFAULT true NOT NULL,
    device_cost_method text DEFAULT 'specific_identification'::text NOT NULL,
    accessory_cost_method text DEFAULT 'moving_weighted_average'::text NOT NULL,
    accessory_cost_policy_status text DEFAULT 'provisional_review_before_business_use'::text NOT NULL,
    allow_retrospective_recosting boolean DEFAULT false NOT NULL,
    allow_backdated_posting boolean DEFAULT false NOT NULL,
    warranty_terms_text text DEFAULT ''::text NOT NULL,
    warranty_duration_days integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id text,
    business_profile text DEFAULT 'electronics'::text NOT NULL,
    capability_device_identity boolean DEFAULT true NOT NULL,
    capability_trade_ins boolean DEFAULT true NOT NULL,
    capability_warranties boolean DEFAULT true NOT NULL,
    capability_immediate_services boolean DEFAULT true NOT NULL,
    current_location_id text DEFAULT 'loc_current_shop'::text NOT NULL,
    capability_delivery boolean DEFAULT false NOT NULL,
    expiry_alert_window_days integer DEFAULT 30 NOT NULL,
    configuration_version integer DEFAULT 1 NOT NULL,
    onboarding_completed_at timestamp with time zone,
    business_address text,
    business_phone text,
    business_email text,
    document_template_default text DEFAULT 'simple'::text NOT NULL,
    document_paper_default text DEFAULT 'a4'::text NOT NULL,
    quote_validity_days integer,
    invoice_default_notes text,
    quote_default_terms text,
    payment_details_text text,
    receipt_footer_text text,
    return_policy_text text,
    receipt_shows_reference_notes boolean DEFAULT false NOT NULL,
    invoice_number_prefix text,
    quote_number_prefix text,
    current_logo_asset_id text,
    business_website text,
    commercial_registration text,
    tax_number text,
    country_code text DEFAULT 'QA'::text NOT NULL,
    time_zone text DEFAULT 'Asia/Qatar'::text NOT NULL,
    starts_empty boolean DEFAULT false NOT NULL,
    capability_table_service boolean DEFAULT false NOT NULL,
    service_charge_percent numeric(5,2),
    service_charge_dine_in_only boolean DEFAULT true NOT NULL,
    CONSTRAINT shop_settings_accessory_cost_method_check CHECK ((accessory_cost_method = 'moving_weighted_average'::text)),
    CONSTRAINT shop_settings_allow_backdated_posting_check CHECK ((allow_backdated_posting = false)),
    CONSTRAINT shop_settings_allow_retrospective_recosting_check CHECK ((allow_retrospective_recosting = false)),
    CONSTRAINT shop_settings_base_currency_valid CHECK ((base_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT shop_settings_business_address_check CHECK (((business_address IS NULL) OR (char_length(business_address) <= 2000))),
    CONSTRAINT shop_settings_business_email_check CHECK (((business_email IS NULL) OR (char_length(business_email) <= 254))),
    CONSTRAINT shop_settings_business_phone_check CHECK (((business_phone IS NULL) OR (char_length(business_phone) <= 80))),
    CONSTRAINT shop_settings_business_profile_check CHECK ((business_profile = ANY (ARRAY['electronics'::text, 'general_retail'::text, 'restaurant'::text]))),
    CONSTRAINT shop_settings_business_website_valid CHECK (((business_website IS NULL) OR ((char_length(business_website) >= 4) AND (char_length(business_website) <= 253)))),
    CONSTRAINT shop_settings_capability_dependencies CHECK ((((NOT capability_trade_ins) OR capability_device_identity) AND ((NOT capability_warranties) OR capability_device_identity) AND ((business_profile <> 'electronics'::text) OR capability_device_identity))),
    CONSTRAINT shop_settings_check CHECK (((tax_applied = false) OR (tax_configured = true))),
    CONSTRAINT shop_settings_commercial_registration_valid CHECK (((commercial_registration IS NULL) OR ((char_length(commercial_registration) >= 1) AND (char_length(commercial_registration) <= 40)))),
    CONSTRAINT shop_settings_compliance_certified_check CHECK ((compliance_certified = false)),
    CONSTRAINT shop_settings_configuration_version_check CHECK ((configuration_version >= 1)),
    CONSTRAINT shop_settings_country_code_valid CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT shop_settings_device_cost_method_check CHECK ((device_cost_method = 'specific_identification'::text)),
    CONSTRAINT shop_settings_document_paper_default_check CHECK ((document_paper_default = ANY (ARRAY['a4'::text, 'a5'::text, 'thermal'::text]))),
    CONSTRAINT shop_settings_document_template_default_check CHECK ((document_template_default = ANY (ARRAY['simple'::text, 'detailed'::text]))),
    CONSTRAINT shop_settings_expiry_alert_window_days_check CHECK (((expiry_alert_window_days >= 0) AND (expiry_alert_window_days <= 365))),
    CONSTRAINT shop_settings_id_check CHECK ((id = 1)),
    CONSTRAINT shop_settings_invoice_default_notes_valid CHECK (((invoice_default_notes IS NULL) OR (((char_length(invoice_default_notes) >= 1) AND (char_length(invoice_default_notes) <= 2000)) AND (btrim(invoice_default_notes) <> ''::text)))),
    CONSTRAINT shop_settings_invoice_number_prefix_valid CHECK (((invoice_number_prefix IS NULL) OR ((invoice_number_prefix ~ '^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$'::text) AND (strpos(invoice_number_prefix, '--'::text) = 0)))),
    CONSTRAINT shop_settings_money_scale_valid CHECK ((money_scale = ANY (ARRAY[0, 2, 3]))),
    CONSTRAINT shop_settings_not_legal_guidance_check CHECK ((not_legal_guidance = true)),
    CONSTRAINT shop_settings_payment_details_text_valid CHECK (((payment_details_text IS NULL) OR (((char_length(payment_details_text) >= 1) AND (char_length(payment_details_text) <= 2000)) AND (btrim(payment_details_text) <> ''::text)))),
    CONSTRAINT shop_settings_quote_default_terms_valid CHECK (((quote_default_terms IS NULL) OR (((char_length(quote_default_terms) >= 1) AND (char_length(quote_default_terms) <= 4000)) AND (btrim(quote_default_terms) <> ''::text)))),
    CONSTRAINT shop_settings_quote_number_prefix_valid CHECK (((quote_number_prefix IS NULL) OR ((quote_number_prefix ~ '^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$'::text) AND (strpos(quote_number_prefix, '--'::text) = 0)))),
    CONSTRAINT shop_settings_quote_validity_days_range CHECK (((quote_validity_days IS NULL) OR ((quote_validity_days >= 1) AND (quote_validity_days <= 365)))),
    CONSTRAINT shop_settings_receipt_footer_text_valid CHECK (((receipt_footer_text IS NULL) OR (((char_length(receipt_footer_text) >= 1) AND (char_length(receipt_footer_text) <= 500)) AND (btrim(receipt_footer_text) <> ''::text)))),
    CONSTRAINT shop_settings_restaurant_without_devices CHECK (((business_profile <> 'restaurant'::text) OR (NOT capability_device_identity))),
    CONSTRAINT shop_settings_return_policy_text_valid CHECK (((return_policy_text IS NULL) OR (((char_length(return_policy_text) >= 1) AND (char_length(return_policy_text) <= 2000)) AND (btrim(return_policy_text) <> ''::text)))),
    CONSTRAINT shop_settings_rounding_mode_check CHECK ((rounding_mode = 'half_up_away'::text)),
    CONSTRAINT shop_settings_service_charge_percent_valid CHECK (((service_charge_percent IS NULL) OR ((service_charge_percent > (0)::numeric) AND (service_charge_percent <= (50)::numeric)))),
    CONSTRAINT shop_settings_tax_number_valid CHECK (((tax_number IS NULL) OR ((char_length(tax_number) >= 1) AND (char_length(tax_number) <= 40)))),
    CONSTRAINT shop_settings_time_zone_valid CHECK (((char_length(time_zone) >= 1) AND (char_length(time_zone) <= 64))),
    CONSTRAINT shop_settings_warranty_duration_days_check CHECK (((warranty_duration_days IS NULL) OR (warranty_duration_days >= 0)))
);


--
-- Name: COLUMN shop_settings.starts_empty; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.shop_settings.starts_empty IS 'Record tables open with only the name column; set at first setup completion from 0107 on.';


--
-- Name: staff_permission_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_permission_overrides (
    user_id text NOT NULL,
    permission text NOT NULL,
    allowed boolean NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT staff_permission_overrides_permission_length CHECK (((char_length(permission) >= 1) AND (char_length(permission) <= 64)))
);


--
-- Name: stock_cost_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_cost_events (
    id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    variant_id text NOT NULL,
    device_id text,
    quantity numeric(20,4) NOT NULL,
    unit_cost numeric(20,2) NOT NULL,
    value_amount numeric(20,2) NOT NULL,
    event_kind text NOT NULL,
    document_id text,
    journal_id text,
    created_by_user_id text,
    location_id text NOT NULL,
    location_provenance text NOT NULL,
    event_seq bigint NOT NULL,
    transaction_date date,
    transaction_sequence bigint,
    transaction_date_source text,
    CONSTRAINT stock_cost_events_check CHECK ((((device_id IS NOT NULL) AND (quantity = ANY (ARRAY[(1)::numeric, ('-1'::integer)::numeric]))) OR (device_id IS NULL))),
    CONSTRAINT stock_cost_events_event_kind_check CHECK ((event_kind = ANY (ARRAY['receipt'::text, 'sale'::text, 'return_in'::text, 'return_out'::text, 'adjustment'::text, 'opening'::text, 'recipe_use'::text]))),
    CONSTRAINT stock_cost_events_location_provenance_valid CHECK ((location_provenance = ANY (ARRAY['legacy_current_shop_backfill'::text, 'captured_current_shop'::text, 'inherited_original_event'::text, 'inherited_device_state'::text, 'stocktake_posting'::text, 'standalone_adjustment'::text, 'transfer_dispatch'::text, 'transfer_receipt'::text, 'transfer_return'::text, 'transfer_loss'::text]))),
    CONSTRAINT stock_cost_events_transaction_date_source_check CHECK ((transaction_date_source = ANY (ARRAY['explicit'::text, 'server_today'::text])))
);


--
-- Name: stock_cost_events_event_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_cost_events_event_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_cost_events_event_seq_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_cost_events_event_seq_seq OWNED BY public.stock_cost_events.event_seq;


--
-- Name: stocktake_count_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktake_count_lines (
    id text NOT NULL,
    session_id text NOT NULL,
    variant_id text NOT NULL,
    device_id text,
    counted_quantity numeric(20,4) NOT NULL,
    recount_confirmed boolean DEFAULT false NOT NULL,
    counted_by_user_id text,
    counted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stocktake_count_lines_check CHECK ((((device_id IS NULL) AND (counted_quantity >= (0)::numeric)) OR ((device_id IS NOT NULL) AND (counted_quantity = ANY (ARRAY[(0)::numeric, (1)::numeric]))))),
    CONSTRAINT stocktake_count_lines_counted_quantity_check CHECK ((counted_quantity >= (0)::numeric))
);


--
-- Name: stocktake_expected_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktake_expected_lines (
    id text NOT NULL,
    session_id text NOT NULL,
    variant_id text NOT NULL,
    device_id text,
    expected_quantity numeric(20,4) NOT NULL,
    expected_unit_cost numeric(20,2) NOT NULL,
    expected_value numeric(20,2) NOT NULL,
    CONSTRAINT stocktake_expected_lines_check CHECK ((((device_id IS NULL) AND (expected_quantity >= (0)::numeric)) OR ((device_id IS NOT NULL) AND (expected_quantity = ANY (ARRAY[(0)::numeric, (1)::numeric]))))),
    CONSTRAINT stocktake_expected_lines_expected_quantity_check CHECK ((expected_quantity >= (0)::numeric)),
    CONSTRAINT stocktake_expected_lines_expected_unit_cost_check CHECK ((expected_unit_cost >= (0)::numeric)),
    CONSTRAINT stocktake_expected_lines_expected_value_check CHECK ((expected_value >= (0)::numeric))
);


--
-- Name: stocktake_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktake_sessions (
    id text NOT NULL,
    location_id text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    snapshot_at timestamp with time zone DEFAULT now() NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    idempotency_key text,
    created_by_user_id text,
    updated_by_user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    snapshot_max_seq bigint DEFAULT 0 NOT NULL,
    recount_outstanding boolean DEFAULT false NOT NULL,
    approval_reason text DEFAULT ''::text NOT NULL,
    approved_by_user_id text,
    posted_document_id text,
    posted_at timestamp with time zone,
    CONSTRAINT stocktake_sessions_note_check CHECK (((note = btrim(note)) AND (char_length(note) <= 500))),
    CONSTRAINT stocktake_sessions_status_check CHECK ((status = 'draft'::text)),
    CONSTRAINT stocktake_sessions_version_check CHECK ((version >= 1))
);


--
-- Name: stocktake_surplus_costs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktake_surplus_costs (
    session_id text NOT NULL,
    variant_id text NOT NULL,
    unit_cost numeric(20,2) NOT NULL,
    CONSTRAINT stocktake_surplus_costs_unit_cost_check CHECK ((unit_cost > (0)::numeric))
);


--
-- Name: subledger_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subledger_entries (
    id text NOT NULL,
    party_id text NOT NULL,
    entry_kind text NOT NULL,
    document_id text NOT NULL,
    journal_id text,
    amount numeric(20,2) NOT NULL,
    open_amount numeric(20,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_terms_days_snapshot integer,
    due_on date,
    payment_terms_snapshot_source text,
    CONSTRAINT subledger_entries_amount_check CHECK ((amount <> (0)::numeric)),
    CONSTRAINT subledger_entries_check CHECK ((((amount > (0)::numeric) AND (open_amount >= (0)::numeric) AND (open_amount <= amount)) OR ((amount < (0)::numeric) AND (open_amount <= (0)::numeric) AND (open_amount >= amount)))),
    CONSTRAINT subledger_entries_entry_kind_check CHECK ((entry_kind = ANY (ARRAY['receivable'::text, 'payable'::text, 'customer_deposit'::text, 'supplier_advance'::text]))),
    CONSTRAINT subledger_entries_payment_terms_days_snapshot_check CHECK (((payment_terms_days_snapshot IS NULL) OR ((payment_terms_days_snapshot >= 0) AND (payment_terms_days_snapshot <= 3650)))),
    CONSTRAINT subledger_entries_payment_terms_snapshot_source_check CHECK ((payment_terms_snapshot_source = ANY (ARRAY['captured_at_posting'::text, 'legacy_unknown'::text, 'accepted_quote_revision'::text, 'invoice_override'::text, 'owner_correction'::text])))
);


--
-- Name: transaction_date_cursor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.transaction_date_cursor (
    singleton boolean DEFAULT true NOT NULL,
    last_date date,
    last_sequence bigint DEFAULT 0 NOT NULL,
    admitted_txid bigint,
    admitted_date date,
    admitted_today date,
    admitted_sequence bigint,
    admitted_source text,
    admitted_reason text,
    admitted_actor text,
    CONSTRAINT transaction_date_cursor_admitted_source_check CHECK ((admitted_source = ANY (ARRAY['explicit'::text, 'server_today'::text]))),
    CONSTRAINT transaction_date_cursor_last_sequence_check CHECK ((last_sequence >= 0)),
    CONSTRAINT transaction_date_cursor_singleton_check CHECK (singleton)
);


--
-- Name: user_avatars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_avatars (
    user_id text NOT NULL,
    bytes bytea NOT NULL,
    mime text NOT NULL,
    sha256 text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_avatars_mime_valid CHECK ((mime = ANY (ARRAY['image/png'::text, 'image/webp'::text, 'image/jpeg'::text]))),
    CONSTRAINT user_avatars_sha256_valid CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT user_avatars_size_valid CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 131072)))
);


--
-- Name: user_notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_notification_preferences (
    user_id text NOT NULL,
    payment_received boolean DEFAULT true NOT NULL,
    invoice_overdue boolean DEFAULT true NOT NULL,
    quote_decided boolean DEFAULT true NOT NULL,
    weekly_summary boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_onboarding_marks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_onboarding_marks (
    user_id text NOT NULL,
    mark text NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_onboarding_marks_mark_valid CHECK ((mark ~ '^[a-z][a-z0-9.-]{0,63}$'::text))
);


--
-- Name: user_two_factor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_two_factor (
    user_id text NOT NULL,
    secret text NOT NULL,
    enabled_at timestamp with time zone,
    last_step bigint,
    recovery_hashes text[] DEFAULT '{}'::text[] NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_two_factor_failed_valid CHECK (((failed_attempts >= 0) AND (failed_attempts <= 5))),
    CONSTRAINT user_two_factor_recovery_valid CHECK ((cardinality(recovery_hashes) <= 10)),
    CONSTRAINT user_two_factor_secret_valid CHECK ((secret ~ '^[A-Z2-7]{32}$'::text))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id text NOT NULL,
    username text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    permissions_version integer DEFAULT 1 NOT NULL,
    CONSTRAINT users_permissions_version_positive CHECK ((permissions_version >= 1)),
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'accountant'::text, 'cashier'::text])))
);


--
-- Name: variant_lot_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.variant_lot_settings (
    variant_id text NOT NULL,
    lot_tracking boolean DEFAULT false NOT NULL,
    expiry_tracking boolean DEFAULT false NOT NULL,
    alert_window_days integer DEFAULT 30 NOT NULL,
    updated_by_user_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT variant_lot_settings_alert_window_days_check CHECK (((alert_window_days >= 0) AND (alert_window_days <= 365))),
    CONSTRAINT variant_lot_settings_check CHECK ((lot_tracking OR (NOT expiry_tracking)))
);


--
-- Name: variant_reorder_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.variant_reorder_policies (
    variant_id text NOT NULL,
    reorder_point numeric(20,4) NOT NULL,
    target_quantity numeric(20,4) NOT NULL,
    preferred_supplier_id text,
    updated_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT variant_reorder_policies_check CHECK ((target_quantity >= reorder_point)),
    CONSTRAINT variant_reorder_policies_reorder_point_check CHECK (((reorder_point >= (0)::numeric) AND (scale(reorder_point) <= 4))),
    CONSTRAINT variant_reorder_policies_target_quantity_check CHECK (((target_quantity >= (0)::numeric) AND (scale(target_quantity) <= 4)))
);


--
-- Name: variants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.variants (
    id text NOT NULL,
    product_id text NOT NULL,
    sku text NOT NULL,
    name text NOT NULL,
    tracking_mode text NOT NULL,
    condition_default text NOT NULL,
    required_identifier_kind text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    barcode text,
    base_selling_price numeric(20,2),
    base_unit_id text,
    stock_precision_class text,
    unit_configuration_version integer DEFAULT 0 NOT NULL,
    trim_id text,
    reference_cost numeric(20,2),
    stock_mode text DEFAULT 'counted'::text NOT NULL,
    CONSTRAINT variants_barcode_not_blank CHECK (((barcode IS NULL) OR (btrim(barcode) <> ''::text))),
    CONSTRAINT variants_base_selling_price_check CHECK (((base_selling_price IS NULL) OR (base_selling_price > (0)::numeric))),
    CONSTRAINT variants_base_unit_tracking_check CHECK (((base_unit_id IS NULL) OR (tracking_mode = 'quantity'::text))),
    CONSTRAINT variants_check CHECK ((((tracking_mode = 'serialized'::text) AND (required_identifier_kind IS NOT NULL)) OR ((tracking_mode = 'quantity'::text) AND (required_identifier_kind IS NULL)))),
    CONSTRAINT variants_condition_default_check CHECK ((condition_default = ANY (ARRAY['new'::text, 'used'::text, 'refurbished'::text]))),
    CONSTRAINT variants_made_to_order_quantity CHECK (((stock_mode = 'counted'::text) OR (tracking_mode = 'quantity'::text))),
    CONSTRAINT variants_reference_cost_positive CHECK (((reference_cost IS NULL) OR (reference_cost > (0)::numeric))),
    CONSTRAINT variants_required_identifier_kind_check CHECK (((required_identifier_kind IS NULL) OR (required_identifier_kind = ANY (ARRAY['imei'::text, 'serial'::text])))),
    CONSTRAINT variants_stock_mode_valid CHECK ((stock_mode = ANY (ARRAY['counted'::text, 'made_to_order'::text]))),
    CONSTRAINT variants_stock_precision_class_check CHECK ((stock_precision_class = ANY (ARRAY['whole'::text, 'measured'::text]))),
    CONSTRAINT variants_stock_precision_configuration_check CHECK (((stock_precision_class IS NULL) OR ((tracking_mode = 'quantity'::text) AND (base_unit_id IS NOT NULL)))),
    CONSTRAINT variants_tracking_mode_check CHECK ((tracking_mode = ANY (ARRAY['serialized'::text, 'quantity'::text]))),
    CONSTRAINT variants_unit_configuration_version_check CHECK ((unit_configuration_version >= 0))
);


--
-- Name: warranty_claim_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.warranty_claim_events (
    id text NOT NULL,
    claim_id text NOT NULL,
    from_status text,
    to_status text NOT NULL,
    notes_snapshot text DEFAULT ''::text NOT NULL,
    actor_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: warranty_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.warranty_claims (
    id text NOT NULL,
    warranty_id text NOT NULL,
    document_id text,
    status text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    version integer DEFAULT 1 NOT NULL,
    updated_by_user_id text,
    CONSTRAINT warranty_claims_status_check CHECK ((status = ANY (ARRAY['open'::text, 'noted'::text, 'closed'::text]))),
    CONSTRAINT warranty_claims_version_check CHECK ((version > 0))
);


--
-- Name: warranty_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.warranty_policies (
    id text NOT NULL,
    name text NOT NULL,
    duration_days integer,
    coverage_text text DEFAULT ''::text NOT NULL,
    not_legal_guidance boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_user_id text,
    CONSTRAINT warranty_policies_duration_days_check CHECK (((duration_days IS NULL) OR (duration_days >= 0))),
    CONSTRAINT warranty_policies_not_legal_guidance_check CHECK ((not_legal_guidance = true))
);


--
-- Name: stock_cost_events event_seq; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events ALTER COLUMN event_seq SET DEFAULT nextval('public.stock_cost_events_event_seq_seq'::regclass);


--
-- Data for Name: business_allowances; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: business_plans; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: businesses; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_announcement_dismissals; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_announcements; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_audit; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_daily_totals; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_notices; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_operator_photos; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_operator_two_factor; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_operators; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_plans; Type: TABLE DATA; Schema: kawave_control; Owner: -
--

INSERT INTO kawave_control.console_plans VALUES
	('unlimited', 'Unlimited', NULL, NULL, NULL, NULL, NULL, NULL, NULL, '{document_email}', false, 1, '2026-12-11 05:12:19.282636+00', '2026-12-11 05:12:19.282636+00'),
	('starter', 'Starter', 3, 1, NULL, NULL, 1, NULL, NULL, '{document_email}', true, 1, '2026-12-11 05:12:19.282798+00', '2026-12-11 05:12:19.282798+00');


--
-- Data for Name: console_sessions; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_settings; Type: TABLE DATA; Schema: kawave_control; Owner: -
--

INSERT INTO kawave_control.console_settings VALUES
	(true, true, true, true, NULL, '{}', NULL, NULL, 1, '2026-12-11 05:12:19.290662+00', NULL);


--
-- Data for Name: console_setup_links; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: console_shop_notes; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: control_schema_migrations; Type: TABLE DATA; Schema: kawave_control; Owner: -
--

INSERT INTO kawave_control.control_schema_migrations VALUES
	(1, 'control plane', '2026-12-11 05:12:19.213075+00', true, '\x6a98e18ced457e2ccc297eae470aa07dd8c00310699d6645d47e8c8c4f77e1d6458a179e2fd66afdf04edab67fe0431e', 12483583),
	(2, 'email outbox', '2026-12-11 05:12:19.227091+00', true, '\x779cbb8a6dc902071fcf7d09b8cf4b39b49371c0d03c47b95be1032fee317ce22d8c6169aec471b1db6ca0b794aeabb7', 4698083),
	(3, 'email quota events', '2026-12-11 05:12:19.232484+00', true, '\x1710ca1577bd222e64eec819e6322e342c6a374ba1de8258dc80906dfc32b7ef626f15c3a2c5082a00c58ea73d3d5703', 2632291),
	(4, 'credential throttle', '2026-12-11 05:12:19.235778+00', true, '\xba20be3e98423b19e27373830cdbc1a47b76e603d99355ae88b8228fe25f43076c180786236127480133297d472cc00f', 2514750),
	(5, 'lifecycle caps', '2026-12-11 05:12:19.238829+00', true, '\xe64c5e4d34420f6ec6d8e0a4179c2a5574e27d1edc010047c4651ad679174c33013a9b2c67b5d821324a1d20f58f4d39', 5664458),
	(6, 'business access', '2026-12-11 05:12:19.245012+00', true, '\x9538a8e2da76f14dd0aed42ae113e0667de038f7f7b3ef040dc0718a4ea141ea55aaef22ef9e34ab6a167c274f37ccdc', 5601917),
	(10, 'external sign in', '2026-12-11 05:12:19.251197+00', true, '\xf7f1ae1b29638d7aa5ae8c650ca82d244bf80b8014ee097e1c742444ab6c545f7bc9f7c67c981e656d12eab7529e30b4', 4461667),
	(11, 'shop access', '2026-12-11 05:12:19.256242+00', true, '\x7b9e667bf9d0ff50b8e426722417934fcc9005ff22af6a57f6c5428198e59074b01badfa32390bfcf7e4a0b2142289bc', 2933333),
	(12, 'account security', '2026-12-11 05:12:19.259576+00', true, '\xebe40541476e9a3764df92d101ffe2388579bf3965130eb8318c37074a835f0bd6e2d87aaedaea9b5eb06b5d20050599', 2481167),
	(13, 'console operators', '2026-12-11 05:12:19.262498+00', true, '\xa02100a9676aec38055c119378f1f12cf36b1a22a5baa9aa30c0cefcac06f241b16bb6a2ac26c8075e9c6c0702c97397', 10056542),
	(14, 'console shop actions', '2026-12-11 05:12:19.273016+00', true, '\xce1b262a74ab1b16c36222017ecb4b38706ccdc9128376a26cf53496cdd495f530d6cc62c5e077445e972b07472bfa2b', 3955583),
	(15, 'console people', '2026-12-11 05:12:19.277422+00', true, '\xb00627be2e5316000ea5a02b41f3014b2201f99fd8053a270eee555140668d84849061afb816270a33d8eb7b8bcc6d7a', 1366917),
	(16, 'console plans', '2026-12-11 05:12:19.279217+00', true, '\x32ff77ba5ed1402970313fd564c0eee6743a87942143d5615bf653fa1b2faf5f55c19e7b48e01c21dc48678f70f2009e', 4851000),
	(17, 'console overview', '2026-12-11 05:12:19.284484+00', true, '\x449d7faf94bc05cb9bfe1c7ab16d2117541cc2ae0a4a87df84fd047c8f104dbd0348d6ba3c115ea098d6543da957374e', 3930000),
	(18, 'email outbox shop', '2026-12-11 05:12:19.288844+00', true, '\xb89c12bd29122d094a6a0167c6cac5e7e4a8fbbac7245b80933d36b4aa40554d6a877fbfffd0946da7f79b1d4499119d', 1451625),
	(19, 'console settings', '2026-12-11 05:12:19.290662+00', true, '\x14c52f067c2bb08e9a9a6507f1894cd6aff4d51c1dc51f72adda2094fdede2f4f2aa258b186a80ed3d5e6e6c76438ecb', 4771458),
	(20, 'console support', '2026-12-11 05:12:19.295846+00', true, '\x5baaf209f07f63337cbdaa73db932a83d4fa91fcc282ee9cf8cd362e8d2fda88d81cabde8d8f343584ea751a1066eb71', 3833500),
	(21, 'product lookup answers', '2026-12-11 05:12:19.300082+00', true, '\xb4541800d0b995d1524ae9bd7e0be30349db657db4f0d5c53271cdbe287db4fd948cca47da1d231f295fa8655a54ee4f', 2171375),
	(22, 'no country default', '2026-12-11 05:12:19.302663+00', true, '\x8f697b3208e450105f35d115804a85304b708a29ee345751b27d41b328af513bb8a1e0e6c7f433f42705428864d2d94e', 1330167);


--
-- Data for Name: email_outbox; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: email_quota; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: email_send_events; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: identities; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: identity_links; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: identity_two_factor; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: invitations; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: legacy_business; Type: TABLE DATA; Schema: kawave_control; Owner: -
--

INSERT INTO kawave_control.legacy_business VALUES
	('legacy-public', 'public', '2026-12-11 05:12:19.306125+00');


--
-- Data for Name: lifecycle_caps; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: login_throttle; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: membership_commands; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: memberships; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: oidc_flows; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: product_lookup_answers; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: provisions; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: request_cooldowns; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: sessions; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: shop_exports; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: signup_intents; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: support_requests; Type: TABLE DATA; Schema: kawave_control; Owner: -
--



--
-- Data for Name: _sqlx_migrations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public._sqlx_migrations VALUES
	(1, 'identity', '2026-12-11 05:12:19.330721+00', true, '\x10b2c5188ac94ffe838a6b7283400b7a231721c95b7f37b8d6953c9884b907719f109ee46d45d91d05648b7451eaefc8', 4230917),
	(2, 'settings chart', '2026-12-11 05:12:19.335673+00', true, '\x6161342ca35b7ccba900c9b26f8a67d41d4ccb4f74801289352ffad1b28a11adc5270cc590457d0da972d30c95d72da2', 5240416),
	(3, 'parties catalog', '2026-12-11 05:12:19.341309+00', true, '\x80eb47a4aea21756b7bb9c9813250fa5e972cacf093c3fa8d8d09520d8bcce4cc813e5f61dbcf5b4e7958c7307eced8f', 8550333),
	(4, 'documents ledger', '2026-12-11 05:12:19.350364+00', true, '\x7060f2581d44dfa390354fbc5fab3b0bf9d3a1af727a7ee1018c4f14d6f83f99aa9cb2ce8918ab485baeba74c743a2a9', 10981375),
	(5, 'stock subledger cash warranty', '2026-12-11 05:12:19.361845+00', true, '\x0182db7c1ec983647d4a95fbbe26c111ec682a9b4721429e12aa1722852d7de455f818a654009e48389dbf312a7ecb0e', 10672167),
	(6, 'business ops', '2026-12-11 05:12:19.372987+00', true, '\x94c9a079128c82f1b70da68d55ed5b1df29114b624d41ae375df749fef8dce90f6aa124c1eac19568b311970bbef57a0', 5471375),
	(7, 'review fixes', '2026-12-11 05:12:19.378911+00', true, '\xdf879aa169d900e7ad6c8f3a7050c4bb77101909dbe3c7a0cdcee840abf75af58ef3044b31043123b99dda2a775f6512', 2685334),
	(8, 'line identity snapshot', '2026-12-11 05:12:19.382028+00', true, '\x7b9bcd0f2f66c4b69f7b45898ba8fb9c6020484ff85ce885f359bb4ee0230792cb15fc029839a766848f4fcfe352b854', 1290167),
	(9, 'perf indexes', '2026-12-11 05:12:19.383742+00', true, '\x59e4f46e2c0cb70ffe2ad96203417ff13a1604aeaac906b1782798c2c4814713a182b62a68e9e506a0ae989d562478cb', 2069958),
	(10, 'retail profile capabilities', '2026-12-11 05:12:19.3862+00', true, '\xb12461c81b7f88c991787ad7884a33cb0f9ecabe85b7b3674487443123de79973806e442437b35c637382ed82c7aacc9', 2246333),
	(11, 'variant barcodes', '2026-12-11 05:12:19.388855+00', true, '\x752cd257983acda0967f5abb994f5f889394ed1226ba4aa62aeb2efc52a2605f1df37b30e457ed207acaec28cda18558', 1448667),
	(12, 'catalog categories', '2026-12-11 05:12:19.3907+00', true, '\xff3bfe0d5f1f506c949a15725cebf5b6399f5b3ad0d4c566696a220019c765e8813caf8f3291e81f556084be60f199b1', 2226458),
	(13, 'product attributes', '2026-12-11 05:12:19.393321+00', true, '\x036cc292603c93e088fef5a73661e091295e2414820fc426bc84b5748fd6d796f78306a52715a1dac5a57f555dbfa541', 1416041),
	(14, 'catalog import commits', '2026-12-11 05:12:19.395173+00', true, '\x784355ea7f67aa3ffb51fe239d66d0fa30a1f097c76717825a108895a3e111575d0001fdbc9ba8926046b035ee34d87b', 2005833),
	(15, 'pricing and party terms', '2026-12-11 05:12:19.397553+00', true, '\x204e94530ee87efd37bb57f5944f5742967e2607f71c65be999cbf768254b2594eb9c937db45001edf4fd894c8fd05b2', 6095792),
	(16, 'catalog base units', '2026-12-11 05:12:19.404106+00', true, '\xb764326addc9ad146d725cf9a4b1791b025f385c47c347305733100b202502d9fe234abf771436094e200df0afdbf9d5', 3129625),
	(17, 'inventory locations', '2026-12-11 05:12:19.407675+00', true, '\x401422473bc21245bd81a4c8b5ee84182fb36f64bd8093a9bb278b919ca0a386110ea540fa05591fb8d3ae684fdb7d4a', 3815916),
	(18, 'inventory location serialization', '2026-12-11 05:12:19.411915+00', true, '\x46314cfbbc3f39c9f470602ac5f6d02261b98052ba63d31a04572176705773b36ed30a611d6fd01bdfd59eac4469eb53', 1587167),
	(19, 'stock location identity', '2026-12-11 05:12:19.413947+00', true, '\x894f408b43b6692895f41a064c018f63d29ebfa33ccc5717d08e81275402d14ac6c960f705c432660ca16c0371bfa67b', 3255042),
	(20, 'purchase order lifecycle', '2026-12-11 05:12:19.417639+00', true, '\x9bb7333007a53602ea324825c524fc45cd4b006299e9734008e1dc47ac8d33872d7cc40ad7df6b3af2d2d7252ea55a60', 5652709),
	(21, 'purchase order receipts', '2026-12-11 05:12:19.423821+00', true, '\x9932d3f5981d2624aa394ab4d9a677a4cd1d92079607942ba4c6ba5d84eaccc9802645335e254988f175da916ad1741a', 4565583),
	(22, 'purchase order receiving semantics', '2026-12-11 05:12:19.428877+00', true, '\xd96cf3377cfef51485c9d877be72f2b8579c53c0f079c6707985b710d57a602e90828ab6a262d38115967e2f94cfa040', 2121666),
	(23, 'reorder planning', '2026-12-11 05:12:19.43144+00', true, '\x77f9da91414988b9726a5fcdda98072225ea38c9a9bc9fada12b27e180bbb189b76073dede41fa4cba42f77659d12a3c', 2893750),
	(24, 'purchase order supplier reference', '2026-12-11 05:12:19.434791+00', true, '\x9c06a94c45a186eb7f2bd61fbb4dc8972683f4d98a01478aee3d241b3d2498775b973bc969782c63dd281fe0d0886cf7', 1648458),
	(25, 'sales lifecycle', '2026-12-11 05:12:19.436861+00', true, '\x8567c39cef0b5e396a8bcc079e9eaba8b29b55c5443cc0d55811408479f02cd9179e4361e382cb55e4373376504b9c5a', 9719208),
	(26, 'fulfillment after sales', '2026-12-11 05:12:19.447161+00', true, '\xa5df5a0b8f5a351d2852518e8d5b620839f024e8d52174a49f1eaabf53ee51d8c09b5d7474fdc6b3a1da2f4dc084e24f', 17114416),
	(27, 'daily money reconciliation', '2026-12-11 05:12:19.465014+00', true, '\x3c21c7210eb43dc01ffbf92e86c7547594dd7cda8854a6f0547bb976a004bf124954c26b7b5e296e6105f4467448e19e', 5164458),
	(28, 'due snapshot provenance', '2026-12-11 05:12:19.470642+00', true, '\xe0a30cbbc8e8d868ec7a1e1f649e1268eed6259fc1e27824f04be21faf850eb6fd94226451176912e4624e017c85e4af', 1809750),
	(29, 'catalog unit conversion core', '2026-12-11 05:12:19.472853+00', true, '\x9bf3b940a0471ef46e359457053043f92fd901c5b85c4535de8603a7b5d0bac0946f9ae0f58a1850891b85f60f39b9f7', 5210583),
	(30, 'purchase order pack receipts', '2026-12-11 05:12:19.478501+00', true, '\x0eefde365b76db44c6f8b89e19b12a04ab1864fbdfc8c6d6b9e0fa37460768cf80ce1dbd61cecd915071638afa4ef666', 2169750),
	(31, 'sales work pack fulfillment allocation', '2026-12-11 05:12:19.481137+00', true, '\x4a58bc8296e4d74701c2ca0eec423caa98744a7a21da63936053cf8597fdf3f6303703f9dae131143ad65fd068b895b4', 2358083),
	(32, 'credit controls', '2026-12-11 05:12:19.48397+00', true, '\x6add1351bb52bda56220fd0788f04be7a2d46db7414daf642976a1a60b05301b0e8c758b5ba57c693619a1b118adc319', 3487584),
	(33, 'promotions and discount entitlements', '2026-12-11 05:12:19.48793+00', true, '\xbe871fe27cac1c53e60779a55742253dbdf0b862eca14685433682488ab14eab4353b8805a622758de49e84d2702845e', 5093542),
	(34, 'stocktake drafts', '2026-12-11 05:12:19.493486+00', true, '\xc9a51be7358adb4f9e027d28f01af516d1c7d9a069d273f70cb4045103fbced9cc65990f5db170a5706a4050bf2a23b0', 6268625),
	(35, 'stocktake review fixes', '2026-12-11 05:12:19.500269+00', true, '\x5dbf897642c83ed08e834daf8dd7dbf6af47278dcd9d11878f5fcfb4de7d0a2681328d0913e8930ae73336ef17294533', 3811916),
	(36, 'phase4 posting transfers', '2026-12-11 05:12:19.504697+00', true, '\xa87401d79ed52e4180ee84734f9237e64a6efc9950b5a5445b2ad1b24255780369dc0a45173de462280b15ed89afb689', 12366458),
	(37, 'lots expiry', '2026-12-11 05:12:19.517644+00', true, '\x1417827076769c95dba36048654218bac05fa0b7fd3a29c9a656ee4d8740fad0c5edd6b1eed717049732164f6dea9bcc', 9588916),
	(38, 'lot attribution idempotency', '2026-12-11 05:12:19.528124+00', true, '\x9b30febe725bc946bfb3958baad4b3b53a62405a74dc6bf8a34a07e1b3606619614c0e4b6be64c856bc9551de5b7b7c6', 2189750),
	(39, 'transfer lot legacy budget', '2026-12-11 05:12:19.530964+00', true, '\xb6ca0399c658a1daf5a8e32b58bcc1ea27d860a91c08c511d8db0ff286e631025bcbe6b7a00c303b1bb62ac0fe711e5f', 2591792),
	(40, 'sales reservations', '2026-12-11 05:12:19.533966+00', true, '\x1c008383fc93c7f90c2d053ddcd83f66dc430985dc37d04ea22841a8eef32b0d3bedc9cab873196a88b91d54f9d76742', 5536208),
	(41, 'lot expiry identity', '2026-12-11 05:12:19.540027+00', true, '\x16c51d1da333d9d07dbb41e3da9239b99d2c817d4577599e3fce0fee0ced85a88a8e61601186aa155b5cccfaccb0de8e', 1883375),
	(42, 'party import commits', '2026-12-11 05:12:19.542358+00', true, '\xdbe2c0008fce085eb2a23fb5c937dc8f4b19356f1e57cccadffb0ee24e3c7c2da474201fc38c95167cddb14d81ef22c0', 2304500),
	(43, 'brand logos variant images', '2026-12-11 05:12:19.545115+00', true, '\xbb127c4d3c0db7cbda72aa70c2e969b3c9b279a3c549f3dae07e8a4a09327d8ca1b5036dc79c3c44fcf4ce713dd077b8', 4978750),
	(44, 'product trims', '2026-12-11 05:12:19.550604+00', true, '\x2ac8435b10922268b729dbd7f234f59b481f45e10946b208bd6fef99cf414a937b1f0189be5739512a9e0a102240ad6e', 3247458),
	(45, 'party contacts', '2026-12-11 05:12:19.554315+00', true, '\x4cdc823de3bc9fcc2fa1928239e5fe7ee40aa9fe127b252b02cedecbedda9e27bd6b618a9b1abd60416a1d15dfcf3ab2', 1923500),
	(46, 'variant supplier history index', '2026-12-11 05:12:19.556682+00', true, '\x07eb195dd2150a04953befc5516a68dd5fc2e31760c53fc091fe660052b661da49ad5a3b453c5292054b43bc9eb4c779', 1617250),
	(47, 'relation qualified constraint repair', '2026-12-11 05:12:19.558729+00', true, '\x7743dc61954e6707fe5dc1955832a5d48606d89c0adbd37919ee3d64641454cc72ab72f93a185fa60e443d1e3ad65e8c', 1527666),
	(48, 'managed admin projection', '2026-12-11 05:12:19.560615+00', true, '\xee778d4b4cecb0e7ed2d561fc18960208495d8d0049d25b7cc34511947b72aa44fdbed6513a862ff65afe98de0b62a36', 1641625),
	(49, 'document issue snapshots', '2026-12-11 05:12:19.562785+00', true, '\xebd5bc3a57e2c2ae34c16f4095540c0ac23256699e0742c2988a2de762ad93be736729d08c4735970deac71db837c1bf', 5379042),
	(50, 'audit actor immutability', '2026-12-11 05:12:19.568645+00', true, '\x2e5981e8a31ab6f63afa439d400204eb00d93aaac4da1f0407d132b52b114785328442da4af59334725cbef9733fadf3', 1933458),
	(51, 'document render line seal', '2026-12-11 05:12:19.571021+00', true, '\x3a8c8e02ba0c358b49fda556ec171c1062dbcc8d0571ef2883d00e87ceb3336ed5b1620573c0f0d1f5850607e7b9de39', 1451541),
	(52, 'document lines no truncate', '2026-12-11 05:12:19.572906+00', true, '\x66073d32c440a0f66eed72ebd3fb04642e60a40eb6ee72383a5cb301610f4af16bbe909b49f0e25be173405ca625659d', 1306583),
	(53, 'quote approval', '2026-12-11 05:12:19.574585+00', true, '\xe5a295d117e6d43d66d156ae4d147fae53d9304cbe7e5eeedfd77b44bef08e1515a6acf2378c2bd499f605004e211158', 9161542),
	(57, 'sale credit notes', '2026-12-11 05:12:19.584367+00', true, '\x9bd499743e39dbe3b3991322f3d325c246371d93bbdf48193c08cfdfd76a111b7bcd1a8c17ae6975f555ca0d1a64a468', 7476667),
	(58, 'accepted quote due provenance', '2026-12-11 05:12:19.592341+00', true, '\xfb3438fc139311f7660db1358510bc10ffe14466bbf08ae2ee8e63921906ef7e11cd32c62eafbf589d39ccfd8e217d95', 1612458),
	(61, 'document delivery', '2026-12-11 05:12:19.594378+00', true, '\x03073ee49c9c4b191d8e1516452b240c9dd11b1fa2af3f409d7922880b94e46996bd4f7272c015e41a29a37592909171', 11717041),
	(65, 'business configuration', '2026-12-11 05:12:19.606592+00', true, '\x5b976f0cdceee7471813bfa8f694db93133f05d1f747ee149ea9d43f1fa18e74c9c0e435d049cec3cbc2313d502962a1', 2723708),
	(69, 'accepted quote invoice snapshots', '2026-12-11 05:12:19.609722+00', true, '\xfba6213c5957e5409c0165645a4028f18021741e4c27a1a0e3a2c36abea5e5acbe350c8475d44fb283546792fd636ba3', 2098500),
	(70, 'party commercial profile', '2026-12-11 05:12:19.612319+00', true, '\x5b5c2a82ad1fd44b3f1b6cf0b4cc8ca4101529ff079e39682ccc83beb490dccae870c4fce1193065f01b1271a435ca59', 1701000),
	(71, 'party entity type', '2026-12-11 05:12:19.614462+00', true, '\x6d21d052a3018be6ceb42b5cd90454c5c499d6cbd93d855fc8aec480f49e2357199c1027737b9de867888d3da94c5cf8', 1440125),
	(72, 'transaction dates', '2026-12-11 05:12:19.616274+00', true, '\x816389c1bdec892cf7b35c1a7b53cc3b245c435c5641ebeb6c2ca3ef444443358782d4d7cb398c435c5b709b447352c3', 5807250),
	(73, 'document transaction dates', '2026-12-11 05:12:19.622567+00', true, '\x632a806f3912276371c6465ab63ae8df2ecf163d7bab93aecc40092b96d4edd36aaecab920e692f245135eb8287998cb', 1968875),
	(74, 'party contact details', '2026-12-11 05:12:19.624907+00', true, '\x32cc59e94fe470dec59763ef4607bcf09a9865e6ee0fc9331eff0e8b5998b92a32ecbbd23a04f0ae661b69a94a71bc56', 1602291),
	(75, 'invoice drafts', '2026-12-11 05:12:19.626936+00', true, '\x66b986f67a3bad49797c83d036ae51d43098c3dcee539bc90b75d2a05573c7c52ef09c7050769a3eba0ec9e137296fbf', 4610125),
	(76, 'quote decline', '2026-12-11 05:12:19.631965+00', true, '\xf5e20d7d3524b71f460d77d5372400e3783da5bbcfa37d9c163b0fa6be69b0678ecd2797bc2dadc2384b81cae64c57d4', 3822833),
	(77, 'sale presentation', '2026-12-11 05:12:19.636224+00', true, '\x9bcfc8505f873db76ab52dd7cfdc4868586c7d51299f67d4440b330e3571cdd2218fdbfef55e3d9bfa291882b585757c', 2766958),
	(78, 'document settings', '2026-12-11 05:12:19.639391+00', true, '\xdf6402de5ff3a29162e05f06e726b7cd5e5432e40282ff5bdaa1a829f5be0da3a88c5bba53c8b4925535a3bdfe1377f8', 2776916),
	(79, 'business logo and issue presentation', '2026-12-11 05:12:19.642558+00', true, '\x45e3da80aba52dccedc54b8fe627eeba2e0d91b770fb63d864028ad210f7508be1791c70083a97b4cecc19ebd60fe707', 3685667),
	(80, 'invoice followup', '2026-12-11 05:12:19.646705+00', true, '\x6c1c09b6c9f6dec9fe49923724805f10886b8ebd2803faca3c2ccaf9cf36a98e37f013e21e506e2b672c3614a3a89137', 6811875),
	(81, 'invoice terms override and line discounts', '2026-12-11 05:12:19.653943+00', true, '\x02db6a809a613512b3838cbd123e43200c9218be924700da99363875360db29382d0a3d8c67ff3a4b886298f49caa8ab', 3451291),
	(82, 'pos held carts', '2026-12-11 05:12:19.657844+00', true, '\x1ac1f895c9a452cecc5d2804dc034031164cb0a90cbb83f5147e8c7968bb88ee5b637c648347323a8431cffcd092ff35', 4714833),
	(83, 'staff permissions', '2026-12-11 05:12:19.662986+00', true, '\x9ac4cf7a369064e96b26fbd9bd5194a2c8609518d34a2d36b5ab1dcd13c818bf5c24190832497514ea27d3a2fc7527d8', 2494291),
	(84, 'owner invoice corrections', '2026-12-11 05:12:19.665889+00', true, '\xfb98773b4bb90f522f4fc5162ce2fb7cbc42a603b773ff817654a1bf84b3a484886ee6461285136f89fee34fa005747e', 5478375),
	(85, 'party contact phone map and notes', '2026-12-11 05:12:19.671797+00', true, '\x915e9e89d705d16a376358595ad66397e6e77ea428ff434664df2ddf1791fb9e790ade84a4aea7ce2c3f6411d7c99f79', 4573541),
	(86, 'party note edits', '2026-12-11 05:12:19.676775+00', true, '\xb1e010889336d99f39aaf7ac0633a18e8b0fb2e7ebc131198b046f038c205b885ff20d6e468725704c83290e389d5dd0', 1910250),
	(87, 'party avatars', '2026-12-11 05:12:19.679079+00', true, '\x5107d048ae1b378baded12341820b07b1a5f4add1c901650eced5f2ce4891e210b53a53b65e5f9939b8ba6a0158567a5', 2578084),
	(88, 'party extra contacts', '2026-12-11 05:12:19.68208+00', true, '\xcd664430fbd4b857b16f52b18548d28a6f941902820084a1a694cc0151e3675244b4a367181acb3adc1263eaca3068ad', 2192667),
	(89, 'correction due shift and note keys', '2026-12-11 05:12:19.684675+00', true, '\xfc9a9a444852094101127810a601109157b4bd54c399eb8155571cacef2663405a6eeebec7523d29313789efb1ed33c3', 1944250),
	(90, 'quote draft offer', '2026-12-11 05:12:19.687026+00', true, '\xdd4b89deefb9a3d19b991d1931ee9b7b0c765cc82cede9c7df506f9281c77bc43ff526feef45be1b62cb92fcd834decb', 1456542),
	(91, 'settings account', '2026-12-11 05:12:19.688858+00', true, '\x38f3624a0d97fbc53cee4784b153a6c2ca9d5f2e3075749be418bf3f5cf944a22c1cd5be829b45c17b909e19ce42d0ee', 4792292),
	(92, 'shop country zone currency', '2026-12-11 05:12:19.694064+00', true, '\x863abd81b6de14da1488c8fcd14975ed4749e45d0b0cc14a5fd02ccdb5d4c22ae2553938e8bc3cbe25a0a0e875477f1a', 6209375),
	(93, 'lookup indexes', '2026-12-11 05:12:19.700718+00', true, '\xb79e4476b14e0aed242db41a16de32b7ba4d03bd15db782d64249cd23f38fc24bd590277d81970d63de325d3c0582c3f', 3212666),
	(94, 'location lock per shop', '2026-12-11 05:12:19.704317+00', true, '\xafa6873d5b6bb1cb5cb1d69b81562f14e294755064295abda26b8c8e407aecf34b506028517dcd92803b8bae6dad02b2', 1342417),
	(95, 'journal balance check', '2026-12-11 05:12:19.706062+00', true, '\x992a750ab462718452e7c4f144f56bbd2ac6e35e42836ef6a6eee591019f0024aa6400758bff1da256984fd0930fa54e', 1321416),
	(96, 'calendar events', '2026-12-11 05:12:19.707773+00', true, '\xd023f1097fba6eeb38425d14d32af9ac73c62912844110e545490f4526d1da12678be6090f81a17c56f156ba73a241a6', 5025459),
	(97, 'calendar activity indexes', '2026-12-11 05:12:19.713361+00', true, '\x5fdd7ceaa7ab25760efb65f2aa6c83e677b23e9a5eba49522968706ca36124fb1147b8c8d152e29a0c2ddc10407f2c82', 2184708),
	(98, 'user onboarding marks', '2026-12-11 05:12:19.715954+00', true, '\xbe386ada2b399c2c7a16eb1009aecd595307dabc90ac27741ee890bb08454e6cdecc74a0585a1680278b2e124c784748', 2285375),
	(99, 'label printers', '2026-12-11 05:12:19.718635+00', true, '\xa8e050c8d4037aa116da4b58957b1502415c06a9597231c5f9d78e483e9a0fa6cf26bf64178d8797cadfc8f6511e51d7', 3811000),
	(100, 'variant reference cost', '2026-12-11 05:12:19.722866+00', true, '\x97615c386a28479ca8563454a21d50fa5aa5daf6abc0bc9824aee55a93613df23a96e159347c4e88ec853631a3bbdaf6', 2891667),
	(101, 'custom properties', '2026-12-11 05:12:19.726167+00', true, '\xf313928092c2de3ec7b938cebcfd693e014ec559644fcdcf6c13e0152103e6f30e72f16c69ab3b88c50182d24bd04eee', 4488875),
	(102, 'custom property links', '2026-12-11 05:12:19.73107+00', true, '\x778e2324a6b9c97584b25ebe0f27fd7bf404f3a530f65951b45236f8e832e7f11d148d672037b050b888fb46e557d3da', 1657375),
	(103, 'database view sets', '2026-12-11 05:12:19.733173+00', true, '\x04924902aac3494bd41077c6755fa60661f66ff8838a02ce0a68fcb2977cce5ceccb19883cc53e1d1212135d6fc3d13f', 2558125),
	(104, 'custom property archive and view versions', '2026-12-11 05:12:19.736177+00', true, '\x0cfdb50e47d8b0c4dfdfd1ed867d29ee434f604cdd93703abbdf8a0c79e87f9781e08f780439b5febd7d6768ea367233', 3423792),
	(105, 'custom property status person id', '2026-12-11 05:12:19.739992+00', true, '\x95244c1f069f03853cb661771ba963f462de0285f77484f5304b4bf52a4055bf564f921e30eaebaaef6af546ac091328', 1789292),
	(106, 'custom property categories', '2026-12-11 05:12:19.742154+00', true, '\x29896c71f0e9fb2ac2979b73bbc75d2005af8a281d149163cf7b2ca735ca7d669bb66afe5a24116c76da1d3ea35efe18', 1464750),
	(107, 'shop starts empty', '2026-12-11 05:12:19.744035+00', true, '\x1e8f29b7b247ce457d2e1bdaf93dad53ff8675f898168795d602612b6903a848c32a1191695f25259904737148086f77', 1580167),
	(108, 'record stamps', '2026-12-11 05:12:19.745961+00', true, '\x9859bc35f03ccb165d7fd70e9faf4b9c44198869c780ddadf54e1e2586259aa3bc4ebe49b6a9c202a4418f2790c4d411', 4092750),
	(109, 'custom property link rows', '2026-12-11 05:12:19.750465+00', true, '\x5f34e736d49f3768af43ef576b3bec59a432f1ed84b3d006fedcf5175cbbebf75643de5b6745254d1d48f931ea4ed560', 2983417),
	(110, 'custom property document kinds', '2026-12-11 05:12:19.753817+00', true, '\x54cc6344f29a1e657ca74376056b24fdab9b03ffae79928a237114b4e6833566cdcb4fac9258168730da0700eceacac6', 1779292),
	(111, 'custom property access', '2026-12-11 05:12:19.755991+00', true, '\x8cb8b32b942afa2967b71f4561e58a745333d78a0eaced776e4331b2d6bfd103f85ec9aa4dbbb79f25db252e8a5b6904', 3181375),
	(112, 'custom property lookups', '2026-12-11 05:12:19.759955+00', true, '\xd23c6490e74f66a97c6a5d378b614f1c2c7b0ce93dfa71459f3f4f2ec7068e264cdceb67227412e238ec6dfaa94d698a', 2223125),
	(113, 'quote share links', '2026-12-11 05:12:19.763101+00', true, '\x9fa63b3ae31d591a56548c4e07cb99704fd19af159a833059e1330289804db0c8f91f97a7bbff2113c398209d3c10649', 2688708),
	(114, 'speed indexes', '2026-12-11 05:12:19.766189+00', true, '\x2b475703d44d1c8f7977e5e765a939d0c622dab3203cb9c9cdb64e8e9e909d8ff560bb48d61bfab1c2a5f0d3a6ca3b80', 3126500),
	(115, 'restaurant table service', '2026-12-11 05:12:19.769791+00', true, '\x878ffba67451caaf53fd8982255bb6db3eb6107003981c66608ed0fdf36702f2d2ff59c285d5ffbe95e55b67b3675531', 2842333),
	(116, 'pos quick keys', '2026-12-11 05:12:19.773205+00', true, '\x4ec2b0fa46e093389ce0828415112cb870130fc2d3cbc9076d5f0a1adeb40ac8587da9b25885cd6d505983e048f5e046', 2657750),
	(117, 'cafe menu', '2026-12-11 05:12:19.77619+00', true, '\x34d6ec771c07d9f7e513c6eb47467e2d729cec213038671a184078f1b730711dec65316192a5904ee91a4394967c95f0', 2375667),
	(118, 'made to order', '2026-12-11 05:12:19.779001+00', true, '\x41ff44d1abbcf651b2b665e65055ddfdd53bbc832b9f4868d0f7b74210e7a642fee376c0b384c5c17af0d8bae21e0671', 2283458),
	(119, 'item options', '2026-12-11 05:12:19.7817+00', true, '\xb8978d55796accb92916d2ff7ca7cc7ace4586464c8eaa812055968d27908756cfbc0f479a0d1a8d5b8e1ceba6fbb4a2', 6743458),
	(120, 'sale service facts', '2026-12-11 05:12:19.789051+00', true, '\x69efada9f2bb22a4649d567c37b52b977774fe883bc6daf6710e41be44565bd76b22c436fdf85f30628051c9552c5ab5', 4578375),
	(121, 'tables and kitchen', '2026-12-11 05:12:19.793996+00', true, '\x3a509dc435e4367b0627d90476169daeeaf3a6a76d02e0a125b7b658a3158bd2a1511fd6be4d0f1cb50d3a2a4198f660', 8267292),
	(122, 'tips and service charge', '2026-12-11 05:12:19.802794+00', true, '\xfc5d693254ee3783f49bfd7e5f5f9a93344252c869259df4b0bdf51ce081082c34aace9bc2f992de7e34256ec6d11074', 3549166),
	(123, 'z reports and tip payouts', '2026-12-11 05:12:19.806768+00', true, '\x4f0cbe815e02a87b3d62f19000ab3a922536da3f7e87bf4ff2a898579cac75487977a0d8533bb19251891f3733214fea', 2564458),
	(124, 'recipes and waste', '2026-12-11 05:12:19.809704+00', true, '\xff6e28d738fc1e8f22f22d04fb4ddb46c86cfd440bad60c4319b518d893df4d51ade2d797a1cdca32e448705fb6b49e8', 4272958),
	(125, 'sales channels', '2026-12-11 05:12:19.814424+00', true, '\xe3d06086b6990c17e4ec3cb8e485112ca8e04280d15506f4af1825a0adec45b0e2edcd41d01f2848724f9dae51655180', 4360625),
	(126, 'cafe review fixes', '2026-12-11 05:12:19.819191+00', true, '\xb62493790ee3837c0dacd573aeac9814ae18d5d07f120695243c0113a072407aec96ad7c2d4070aae976c19c7f148d84', 2424666);


--
-- Data for Name: accounting_periods; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.accounting_periods VALUES
	('cb697a2d-6d18-48e6-a637-d2b4d762965d', 'Demo 2026-12', '2026-12-01', '2026-12-31', 'open', NULL, NULL, '2026-12-11 05:12:22.753352+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('948ce6a4-8002-4b60-b4e1-5dd748d6afe9', 'November 2026', '2026-11-01', '2026-11-30', 'closed', '2026-12-11 05:12:23.695295+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.689781+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7');


--
-- Data for Name: accounts; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.accounts VALUES
	('acct-6200', '6200', 'Inventory loss', 'expense', 'operating_expenses', 'inventory_loss', false, false, true, true, '2026-12-11 05:12:19.504697+00'),
	('acct-4200', '4200', 'Inventory gain', 'revenue', 'income', 'inventory_gain', false, false, true, true, '2026-12-11 05:12:19.504697+00'),
	('acct-2150', '2150', 'Tips owed to staff', 'liability', 'current_liabilities', 'tips_payable', false, true, true, true, '2026-12-11 05:12:19.802794+00'),
	('acct-4150', '4150', 'Service charge income', 'revenue', 'income', 'revenue_service_charge', false, false, true, true, '2026-12-11 05:12:19.802794+00'),
	('acct-6150', '6150', 'Delivery app commission', 'expense', 'operating_expenses', 'channel_commission', false, true, true, true, '2026-12-11 05:12:19.814424+00'),
	('acct-1000', '1000', 'Cash on hand', 'asset', 'current_assets', 'cash', false, true, true, true, '2026-12-11 05:12:19.869357+00'),
	('acct-1010', '1010', 'Bank', 'asset', 'current_assets', 'bank', false, true, true, true, '2026-12-11 05:12:19.870458+00'),
	('acct-1020', '1020', 'Card clearing', 'asset', 'current_assets', 'card_clearing', true, false, true, true, '2026-12-11 05:12:19.871139+00'),
	('acct-1100', '1100', 'Customer receivables', 'asset', 'current_assets', 'ar', true, false, true, true, '2026-12-11 05:12:19.871858+00'),
	('acct-1200', '1200', 'Device inventory', 'asset', 'current_assets', 'inventory_device', true, false, true, true, '2026-12-11 05:12:19.872543+00'),
	('acct-1210', '1210', 'Accessory inventory', 'asset', 'current_assets', 'inventory_accessory', true, false, true, true, '2026-12-11 05:12:19.87323+00'),
	('acct-1300', '1300', 'Supplier advances', 'asset', 'current_assets', 'supplier_advance', true, false, true, true, '2026-12-11 05:12:19.873953+00'),
	('acct-2000', '2000', 'Supplier payables', 'liability', 'current_liabilities', 'ap', true, false, true, true, '2026-12-11 05:12:19.874619+00'),
	('acct-2100', '2100', 'Customer deposits', 'liability', 'current_liabilities', 'customer_deposit', true, false, true, true, '2026-12-11 05:12:19.87527+00'),
	('acct-3000', '3000', 'Owner capital', 'equity', 'equity', 'capital', false, true, true, true, '2026-12-11 05:12:19.875948+00'),
	('acct-3100', '3100', 'Retained earnings', 'equity', 'equity', 'retained_earnings', false, true, true, true, '2026-12-11 05:12:19.876594+00'),
	('acct-4000', '4000', 'Device revenue', 'revenue', 'income', 'revenue_device', false, true, true, true, '2026-12-11 05:12:19.877256+00'),
	('acct-4010', '4010', 'Accessory revenue', 'revenue', 'income', 'revenue_accessory', false, true, true, true, '2026-12-11 05:12:19.877917+00'),
	('acct-4020', '4020', 'Service revenue', 'revenue', 'income', 'revenue_service', false, true, true, true, '2026-12-11 05:12:19.878555+00'),
	('acct-4100', '4100', 'Sales returns', 'revenue', 'income', 'contra_revenue_returns', false, true, true, true, '2026-12-11 05:12:19.879171+00'),
	('acct-4110', '4110', 'Sales discounts', 'revenue', 'income', 'contra_revenue_discounts', false, true, true, true, '2026-12-11 05:12:19.879805+00'),
	('acct-5000', '5000', 'Device cost of goods sold', 'expense', 'cogs', 'cogs_device', false, true, true, true, '2026-12-11 05:12:19.880442+00'),
	('acct-5010', '5010', 'Accessory cost of goods sold', 'expense', 'cogs', 'cogs_accessory', false, true, true, true, '2026-12-11 05:12:19.881099+00'),
	('acct-6000', '6000', 'Operating expenses', 'expense', 'operating_expenses', 'opex', false, true, true, true, '2026-12-11 05:12:19.881773+00'),
	('acct-6100', '6100', 'Card settlement fees', 'expense', 'operating_expenses', 'card_fees', false, true, true, true, '2026-12-11 05:12:19.882429+00');


--
-- Data for Name: allocations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.allocations VALUES
	('42d3ae43-3529-49e3-8d98-9586068d19a6', 'f5080f0e-b45b-414c-98be-aba48e043c45', '86f6f71c-b0ff-4e3d-b0ed-9d7ab76c94f4', 5.00, '8499e85d-d3ee-49b1-b758-5cafc21c54d3', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 3, 'server_today');


--
-- Data for Name: audit_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.audit_events VALUES
	('b51ced4b-8118-41f1-b6bb-96011639fcef', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '49b22c4c-a528-4b75-aab5-034260a47959', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 2}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('95d8a625-b171-49b4-8c01-28a84c33d280', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', 'af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 3}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('23f9002b-71bd-4695-aea3-0b62e31470d6', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '0c0995c9-3b7a-43c8-b04c-2826d35bce5a', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 4}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('ee417e10-8007-441d-8b1c-d48a62cd0b29', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '3cfb086a-c84a-4cdf-a999-d771ae6ee49c', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 5}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('d16d1ecd-6f15-4898-857d-68ea6bd0254c', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', 'a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 6}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('0df2b4d5-010e-4a15-b3b7-2ad3172b91b0', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 7}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('f676dd30-641f-4756-b12a-fffaf8c3f795', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', 'ee738766-966e-4b11-8178-c00e0a9eb503', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 8}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('34f3f265-8f7c-4f66-ba85-e8816e5696fb', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '1c4515b1-f3e9-447c-baec-4c25dc1022d6', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 9}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('c30b10a5-5b4f-43d9-a0f7-a8b8d8e7c4e3', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', '5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 10}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('fd6fe5b3-30e2-47c4-97c5-1979752292f6', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'party.import', 'party', 'edf184ec-664b-46d5-8529-84c79079210a', '{"import_key": "sandbox-demo-parties-402a600e44c42a6db8882cef", "row_number": 11}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('66c4ddcf-aa76-442e-a6d5-ca439e27338d', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'catalog_import_committed', 'catalog_import', 'sandbox-demo-catalog-8ca351e33614c891254b86ed', '{"replayed": false, "imported_rows": 15, "trims_created": 0, "products_created": 15, "services_created": 0, "variants_created": 15}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('6ab67652-ef51-4c5a-919c-3ffb5b308a7f', '2026-12-11 05:12:22.753352+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'period.create', 'accounting_period', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '{"name": "Demo 2026-12", "ends_on": "2026-12-31", "starts_on": "2026-12-01"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('7f15c31c-5c4b-4856-a3ef-48b07cd6be33', '2026-12-11 05:12:22.772957+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', '{"after": {"group_prices": [], "base_selling_price": "150.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('4a659cde-feb8-47c0-b3ce-13d63261ed33', '2026-12-11 05:12:22.785511+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', '{"after": {"group_prices": [], "base_selling_price": "150.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('63249337-ee88-44a8-9e9d-9504567f2b16', '2026-12-11 05:12:22.79366+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '48da7831-61e4-4aa2-ba1a-c0eb54c969f3', '{"after": {"group_prices": [], "base_selling_price": "150.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('9647e351-9869-470e-8f4f-14aa24aca446', '2026-12-11 05:12:22.801309+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'fc8d4676-0844-4495-950c-841192a96083', '{"after": {"group_prices": [], "base_selling_price": "150.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('966db023-f3b8-4578-bf5d-0038699573fe', '2026-12-11 05:12:22.808792+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'c4bd20d4-1938-4c5e-82c3-678af5f14cf5', '{"after": {"group_prices": [], "base_selling_price": "150.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('7e2fe734-5ba0-492f-9bf1-5d75c2402877', '2026-12-11 05:12:22.816494+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('163a8f37-4966-4749-82ba-50bfe2fc4043', '2026-12-11 05:12:22.824194+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'c4f132bd-2d68-4502-89bd-4f2d4c2e481d', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('71ef188c-dd19-45a6-8698-aaca57625fa4', '2026-12-11 05:12:22.832012+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('ba644e8a-9b7e-483c-b12c-a5a238de11be', '2026-12-11 05:12:22.839349+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '7f32ea07-a711-439f-862b-225549c2ae81', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('a469835e-7f72-427b-8941-3825a22cca7c', '2026-12-11 05:12:22.847019+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '1d947a73-5926-46f7-846f-8ccbc011548e', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('a6f09fee-c743-48bc-8f0e-86e0770dde9d', '2026-12-11 05:12:22.854588+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '7a44df11-de7d-497e-8a0e-f0e87e3918e0', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('06862aaa-6c08-4f05-8bf5-e881ae29eeb5', '2026-12-11 05:12:22.861817+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '5ccc007f-b81a-4020-982b-cccb45236cd5', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('bfc920cc-dcb5-4a00-8389-9d0c10f9ebac', '2026-12-11 05:12:22.869418+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '20472d0a-00eb-4dbb-8e41-3923be847c80', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('5c600850-7dc4-4211-a35f-5795e907f341', '2026-12-11 05:12:22.876999+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', 'c512f347-8633-4178-90b7-2fbb1ee697a5', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('c0699cfc-3c78-4942-877a-830695de13f5', '2026-12-11 05:12:22.884434+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'item_pricing.replace', 'variant', '44d07f4a-9705-4dc7-a47f-b2411de5e56b', '{"after": {"group_prices": [], "base_selling_price": "15.00"}, "before": {"group_prices": [], "base_selling_price": null}}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('5b2ef12b-73a9-45ee-8c9a-033d73c1c8b6', '2026-12-11 05:12:22.890145+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '1', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 1, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('f63815bd-38f7-49aa-ae34-fc55a49307e7', '2026-12-11 05:12:22.890145+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'supplier_purchase.post', 'document', '6f3d4266-e39a-43f2-9d36-c383249eb188', '{"doc_type": "supplier_purchase", "journal_id": "914bbf64-b5be-4fa5-bf20-a54828f72f95"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('5d32c74f-a3f0-4ae6-b0d0-3f7f1b81cfd1', '2026-12-11 05:12:22.961211+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '2', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 2, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('4ba60d96-9ee3-4a54-8768-778104fbe9bf', '2026-12-11 05:12:22.961211+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sale.post', 'document', '6d10372a-0a34-42ed-b857-9266399be1c6', '{"doc_type": "sale", "journal_id": "adae23f7-0c89-4909-b285-ed865f2aa0b7"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('0d11e909-25b7-4263-9cbe-7bbebe5388b7', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '3', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 3, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('5d6a0adf-033f-4e1c-b10b-94b6e1e65f83', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'customer_receipt.post', 'document', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', '{"doc_type": "customer_receipt", "journal_id": "ba0784f8-ed84-49c7-9150-d39f110bae9c"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('5ea21b8a-dff3-4325-8ea1-ef31e7efe756', '2026-12-11 05:12:23.052006+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '4', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 4, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('b443d199-f88e-4947-af18-c4cb6b5e6163', '2026-12-11 05:12:23.052006+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'supplier_purchase.post', 'document', '9b11ce96-8457-4b17-b5bd-b674b389a310', '{"doc_type": "supplier_purchase", "journal_id": "10984c2f-7588-4e1a-b431-77ad84eca576"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('0939f66b-cb47-440d-bdc1-390903c4a124', '2026-12-11 05:12:23.089061+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '5', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 5, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('ee126b86-5875-416b-9c47-a92c13ec9956', '2026-12-11 05:12:23.089061+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sale.post', 'document', '84570416-41d7-4c48-a55b-2d75cc1942e0', '{"doc_type": "sale", "journal_id": "ada4056a-3398-49fb-9d1f-8ae289338089"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('d41a9b21-9aab-467f-951f-98d84aea97a6', '2026-12-11 05:12:23.120973+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '6', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 6, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('71264831-9245-4c05-93c8-a6e9f707a5a6', '2026-12-11 05:12:23.120973+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'supplier_purchase.post', 'document', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '{"doc_type": "supplier_purchase", "journal_id": "0ada0e9b-91cb-44c0-a806-aac39ed2f301"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('af9f272f-daf1-48dc-a374-2dfdc41ed79f', '2026-12-11 05:12:23.155453+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '7', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 7, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('fead2eb8-7e65-40b6-8d53-38eaa8709e23', '2026-12-11 05:12:23.155453+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sale.post', 'document', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', '{"doc_type": "sale", "journal_id": "2c0df143-14f1-49bc-bb94-c5936f3d806a"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('a9495e70-fbcd-440f-b88e-52358bcd4666', '2026-12-11 05:12:23.184954+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '8', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 8, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('78570340-75ab-4f82-a236-a634146e6513', '2026-12-11 05:12:23.184954+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'supplier_purchase.post', 'document', '4c9de86c-353a-4b31-b199-d3c40d256105', '{"doc_type": "supplier_purchase", "journal_id": "8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('751f50cd-9219-4f03-a678-c85aa6ee1128', '2026-12-11 05:12:23.219528+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '9', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 9, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('334e3bd4-79c3-4870-8331-18d780cc109c', '2026-12-11 05:12:23.219528+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sale.post', 'document', 'be5eb40b-b138-4de3-818d-1703e663fa31', '{"doc_type": "sale", "journal_id": "a9b5cef1-fe07-40a8-be36-1ce28c566442"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('de54d1b3-09b5-4d0a-882a-c4468655269f', '2026-12-11 05:12:23.254251+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '10', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 10, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('3e8e4c6b-9198-48e1-8891-8641e7897bb9', '2026-12-11 05:12:23.254251+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'supplier_purchase.post', 'document', '0de433a1-13c4-49e1-b7b9-f733e10530df', '{"doc_type": "supplier_purchase", "journal_id": "d7538657-47e2-4d29-b4e3-5d6dc4fb84f2"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('38b4f51b-5399-4d97-b0c5-d48e4f9bd3c9', '2026-12-11 05:12:23.292734+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'transaction_date.post', 'economic_command', '11', '{"backdate_reason": null, "transaction_date": "2026-12-11", "transaction_sequence": 11, "transaction_date_source": "server_today"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('2faa7a58-1c46-48ea-a127-6f99cc5d3348', '2026-12-11 05:12:23.292734+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sale.post', 'document', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', '{"doc_type": "sale", "journal_id": "55b1290c-1aec-4cec-8264-0f66320883b5"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('fa171df2-cdbd-490c-a202-f3575b867e31', '2026-12-11 05:12:23.689781+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'period.create', 'accounting_period', '948ce6a4-8002-4b60-b4e1-5dd748d6afe9', '{"name": "November 2026", "ends_on": "2026-11-30", "starts_on": "2026-11-01"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}'),
	('51f0c875-2444-411c-af9d-a79ff85fb2d5', '2026-12-11 05:12:23.695295+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'period.close', 'accounting_period', '948ce6a4-8002-4b60-b4e1-5dd748d6afe9', '{"name": "November 2026", "ends_on": "2026-11-30", "starts_on": "2026-11-01"}', '{"role": "owner", "user_id": "6c4e99c3-c66f-41e3-9b8d-9888be46b6d7", "username": "sandbox_owner", "provenance": "recorded_at_event"}');


--
-- Data for Name: brands; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.brands VALUES
	('0fb4e38b-f307-48b8-a35f-47cbe8152d89', 'Demo Mobile', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('8ee98d09-5a93-42fe-9e39-4e91d5b3dd0b', 'Demo Tech', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('70448ee2-f253-4883-a117-e2ce5ddd618b', 'Demo Wear', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('99faa694-261d-4904-bc31-1be2d8dbfa08', 'Demo Audio', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('490377ad-db74-4bb6-9c4d-8e3e992a3c2c', 'Demo Connect', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('3113185d-3ba3-4169-861e-9671b5bf0b2e', 'Demo Power', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('2f57903c-3e5e-4a8e-bc18-47f4598b4371', 'Demo Protect', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('e33f04c6-588a-444e-8e0c-99664055b98b', 'Demo Office', NULL, NULL, true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7');


--
-- Data for Name: built_in_property_labels; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: business_logo_assets; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: calendar_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: card_settlement_sources; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: card_settlements; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: cash_session_movements; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: cash_session_z_reports; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: cash_sessions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: catalog_base_units; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: catalog_categories; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: catalog_import_commits; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.catalog_import_commits VALUES
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sandbox-demo-catalog-8ca351e33614c891254b86ed', '8ca351e33614c891254b86ed775e22ecdd99f4594dc6768a1b0e615337cbcea0', '{"replayed": false, "imported_rows": 15, "trims_created": 0, "products_created": 15, "services_created": 0, "variants_created": 15}', '2026-12-11 05:12:22.71687+00');


--
-- Data for Name: catalog_pack_versions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: catalog_unit_mutations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: credit_limit_overrides; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: custom_properties; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: custom_property_access; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: custom_property_links; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: custom_property_values; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: customer_groups; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: database_view_sets; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: device_identifier_corrections; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: device_identifiers; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.device_identifiers VALUES
	('bbfdbe30-6f0a-4125-8577-5f51fb65cd01', '19390d03-56a3-43a6-afad-3c0462601bfe', 'imei', '990000000000010', NULL, '2026-12-11 05:12:22.890145+00'),
	('89063695-8f13-4078-9f93-2be6dd947f1b', 'e2b0c89d-4664-478b-a3d8-2ccf29b33dd0', 'imei', '990000000000028', NULL, '2026-12-11 05:12:23.052006+00'),
	('bff9eb23-2c12-462f-9b50-1bb3d84280f0', '3d4bc90b-f2e2-4753-a080-e6966b55bbfb', 'serial', 'DEMO-SERIAL-003', 'Demo Tech', '2026-12-11 05:12:23.120973+00'),
	('ed00feda-982b-43a3-aaf6-55986a7849a3', '75c0cdea-0aee-4bef-b65f-6ccdeeb0427f', 'serial', 'DEMO-SERIAL-004', 'Demo Tech', '2026-12-11 05:12:23.184954+00'),
	('e92be30e-1d5d-4ec6-a1fd-20787ba7cfc1', '32786ae8-89f0-44ad-8519-0fad9bf66b75', 'serial', 'DEMO-SERIAL-005', 'Demo Wear', '2026-12-11 05:12:23.254251+00');


--
-- Data for Name: device_warranties; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: devices; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.devices VALUES
	('19390d03-56a3-43a6-afad-3c0462601bfe', '43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', 'new', 'available', 100.00, 100.00, '', '2026-12-11 05:12:22.890145+00', '2026-12-11 05:12:22.890145+00', 'loc_current_shop', 'captured_current_shop'),
	('e2b0c89d-4664-478b-a3d8-2ccf29b33dd0', 'aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', 'new', 'available', 100.00, 100.00, '', '2026-12-11 05:12:23.052006+00', '2026-12-11 05:12:23.052006+00', 'loc_current_shop', 'captured_current_shop'),
	('3d4bc90b-f2e2-4753-a080-e6966b55bbfb', '48da7831-61e4-4aa2-ba1a-c0eb54c969f3', 'new', 'available', 100.00, 100.00, '', '2026-12-11 05:12:23.120973+00', '2026-12-11 05:12:23.120973+00', 'loc_current_shop', 'captured_current_shop'),
	('75c0cdea-0aee-4bef-b65f-6ccdeeb0427f', 'fc8d4676-0844-4495-950c-841192a96083', 'new', 'available', 100.00, 100.00, '', '2026-12-11 05:12:23.184954+00', '2026-12-11 05:12:23.184954+00', 'loc_current_shop', 'captured_current_shop'),
	('32786ae8-89f0-44ad-8519-0fad9bf66b75', 'c4bd20d4-1938-4c5e-82c3-678af5f14cf5', 'new', 'available', 100.00, 100.00, '', '2026-12-11 05:12:23.254251+00', '2026-12-11 05:12:23.254251+00', 'loc_current_shop', 'captured_current_shop');


--
-- Data for Name: dining_tables; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_artifact_requests; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_artifacts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_corrections; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_deliveries; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_delivery_attempts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_delivery_confirmations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_delivery_deadletters; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_delivery_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_delivery_retry_requests; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_event_outbox; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.document_event_outbox VALUES
	('6f3d4266-e39a-43f2-9d36-c383249eb188:issued:1', '6f3d4266-e39a-43f2-9d36-c383249eb188', 1, 'document.issued', '{"document_id": "6f3d4266-e39a-43f2-9d36-c383249eb188", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:22.890145+00'),
	('6d10372a-0a34-42ed-b857-9266399be1c6:issued:1', '6d10372a-0a34-42ed-b857-9266399be1c6', 1, 'document.issued', '{"document_id": "6d10372a-0a34-42ed-b857-9266399be1c6", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:22.961211+00'),
	('8499e85d-d3ee-49b1-b758-5cafc21c54d3:issued:1', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', 1, 'document.issued', '{"document_id": "8499e85d-d3ee-49b1-b758-5cafc21c54d3", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.011199+00'),
	('9b11ce96-8457-4b17-b5bd-b674b389a310:issued:1', '9b11ce96-8457-4b17-b5bd-b674b389a310', 1, 'document.issued', '{"document_id": "9b11ce96-8457-4b17-b5bd-b674b389a310", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.052006+00'),
	('84570416-41d7-4c48-a55b-2d75cc1942e0:issued:1', '84570416-41d7-4c48-a55b-2d75cc1942e0', 1, 'document.issued', '{"document_id": "84570416-41d7-4c48-a55b-2d75cc1942e0", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.089061+00'),
	('d3619bcd-c940-4b69-bee6-ffe18a2d38b6:issued:1', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', 1, 'document.issued', '{"document_id": "d3619bcd-c940-4b69-bee6-ffe18a2d38b6", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.120973+00'),
	('1fe6dae1-fd50-48a5-8405-0bb7cac7358b:issued:1', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 1, 'document.issued', '{"document_id": "1fe6dae1-fd50-48a5-8405-0bb7cac7358b", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.155453+00'),
	('4c9de86c-353a-4b31-b199-d3c40d256105:issued:1', '4c9de86c-353a-4b31-b199-d3c40d256105', 1, 'document.issued', '{"document_id": "4c9de86c-353a-4b31-b199-d3c40d256105", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.184954+00'),
	('be5eb40b-b138-4de3-818d-1703e663fa31:issued:1', 'be5eb40b-b138-4de3-818d-1703e663fa31', 1, 'document.issued', '{"document_id": "be5eb40b-b138-4de3-818d-1703e663fa31", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.219528+00'),
	('0de433a1-13c4-49e1-b7b9-f733e10530df:issued:1', '0de433a1-13c4-49e1-b7b9-f733e10530df', 1, 'document.issued', '{"document_id": "0de433a1-13c4-49e1-b7b9-f733e10530df", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.254251+00'),
	('6c8af3f5-4804-4d58-95e1-5e61b9999a9f:issued:1', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 1, 'document.issued', '{"document_id": "6c8af3f5-4804-4d58-95e1-5e61b9999a9f", "contract_version": 1, "snapshot_version": 1}', '2026-12-11 05:12:23.292734+00');


--
-- Data for Name: document_issue_presentations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_issue_sale_channels; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_issue_service_facts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_issue_snapshots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.document_issue_snapshots VALUES
	('6f3d4266-e39a-43f2-9d36-c383249eb188', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Doha Demo Electronics", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:22.890145+00', NULL, NULL),
	('6d10372a-0a34-42ed-b857-9266399be1c6', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Aisha Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:22.961211+00', NULL, NULL),
	('8499e85d-d3ee-49b1-b758-5cafc21c54d3', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Aisha Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.011199+00', NULL, NULL),
	('9b11ce96-8457-4b17-b5bd-b674b389a310', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Gulf Demo Accessories", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.052006+00', NULL, NULL),
	('84570416-41d7-4c48-a55b-2d75cc1942e0', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Omar Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.089061+00', NULL, NULL),
	('d3619bcd-c940-4b69-bee6-ffe18a2d38b6', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Pearl Demo Devices", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.120973+00', NULL, NULL),
	('1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Mariam Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.155453+00', NULL, NULL),
	('4c9de86c-353a-4b31-b199-d3c40d256105', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Lusail Demo Supplies", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.184954+00', NULL, NULL),
	('be5eb40b-b138-4de3-818d-1703e663fa31', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Yusuf Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.219528+00', NULL, NULL),
	('0de433a1-13c4-49e1-b7b9-f733e10530df', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "West Bay Demo Trading", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.254251+00', NULL, NULL),
	('6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 1, '{"name": "Khanect shop", "email": null, "phone": null, "address": null}', '{"name": "Noor Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}', 'not_configured', false, '2026-12-11 05:12:23.292734+00', NULL, NULL);


--
-- Data for Name: document_lines; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.document_lines VALUES
	('959c334c-1932-4b24-82af-e0847f1ee128', '6f3d4266-e39a-43f2-9d36-c383249eb188', 1, 'device', '43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', '19390d03-56a3-43a6-afad-3c0462601bfe', NULL, NULL, 1.0000, 100.00, 100.00, 100.00, '', '{"sku": "DEMO-001", "brand": "Demo Mobile", "imeis": ["990000000000010"], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Phone Pro", "service_name": null, "variant_name": "256 GB Black", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('a2eb8ecf-061b-47c8-80d0-4bdcb140d62a', '6f3d4266-e39a-43f2-9d36-c383249eb188', 2, 'accessory', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-006", "brand": "Demo Audio", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Earbuds", "service_name": null, "variant_name": "White", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('38a6f174-f739-4bd9-9bc4-1aa467f31e5e', '6f3d4266-e39a-43f2-9d36-c383249eb188', 3, 'accessory', 'c4f132bd-2d68-4502-89bd-4f2d4c2e481d', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-007", "brand": "Demo Connect", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo USB-C Cable", "service_name": null, "variant_name": "1 metre", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('121e6ab3-9b41-4b71-8f54-256e8466be64', '6d10372a-0a34-42ed-b857-9266399be1c6', 1, 'accessory', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', NULL, NULL, NULL, 1.0000, 15.00, 10.00, 15.00, '', '{"sku": "DEMO-006", "brand": "Demo Audio", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Earbuds", "service_name": null, "variant_name": "White", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', '{"overridden": false, "source_type": "base", "source_label": "Base selling price", "price_group_id": null, "net_entitlement": "15.00", "configured_price": "15.00", "final_unit_price": "15.00", "discount_entitlement": "0.00"}'),
	('7827b555-3803-4428-b5a0-f90b169cb208', '9b11ce96-8457-4b17-b5bd-b674b389a310', 1, 'device', 'aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', 'e2b0c89d-4664-478b-a3d8-2ccf29b33dd0', NULL, NULL, 1.0000, 100.00, 100.00, 100.00, '', '{"sku": "DEMO-002", "brand": "Demo Mobile", "imeis": ["990000000000028"], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Phone Lite", "service_name": null, "variant_name": "128 GB Blue", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('d8f0f68c-113c-4817-b47a-1be6a70fd477', '9b11ce96-8457-4b17-b5bd-b674b389a310', 2, 'accessory', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-008", "brand": "Demo Power", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Charger", "service_name": null, "variant_name": "30 W", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('dcf176dd-e0f6-4c8e-8d57-6549dd787b6a', '9b11ce96-8457-4b17-b5bd-b674b389a310', 3, 'accessory', '7f32ea07-a711-439f-862b-225549c2ae81', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-009", "brand": "Demo Power", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Power Bank", "service_name": null, "variant_name": "10000 mAh", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('64f0404f-6f23-4c8e-88d0-4c4d8869f429', '84570416-41d7-4c48-a55b-2d75cc1942e0', 1, 'accessory', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', NULL, NULL, NULL, 1.0000, 15.00, 10.00, 15.00, '', '{"sku": "DEMO-008", "brand": "Demo Power", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Charger", "service_name": null, "variant_name": "30 W", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', '{"overridden": false, "source_type": "base", "source_label": "Base selling price", "price_group_id": null, "net_entitlement": "15.00", "configured_price": "15.00", "final_unit_price": "15.00", "discount_entitlement": "0.00"}'),
	('f960cd2c-d2ef-4c72-9c05-863af689d69e', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', 1, 'device', '48da7831-61e4-4aa2-ba1a-c0eb54c969f3', '3d4bc90b-f2e2-4753-a080-e6966b55bbfb', NULL, NULL, 1.0000, 100.00, 100.00, 100.00, '', '{"sku": "DEMO-003", "brand": "Demo Tech", "imeis": [], "serial": "DEMO-SERIAL-003", "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Tablet", "service_name": null, "variant_name": "128 GB Grey", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": "Demo Tech"}', NULL),
	('f9a67c2c-ed99-4b47-aff2-8d62719ab9b7', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', 2, 'accessory', '1d947a73-5926-46f7-846f-8ccbc011548e', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-010", "brand": "Demo Protect", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Phone Case", "service_name": null, "variant_name": "Black", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('7f4c7859-b2fc-4bf5-8a59-e66c4322f25a', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', 3, 'accessory', '7a44df11-de7d-497e-8a0e-f0e87e3918e0', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-011", "brand": "Demo Protect", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Screen Protector", "service_name": null, "variant_name": "Glass", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('30a0d8f2-b447-4c14-821b-d54235c12a2a', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 1, 'accessory', '1d947a73-5926-46f7-846f-8ccbc011548e', NULL, NULL, NULL, 1.0000, 15.00, 10.00, 15.00, '', '{"sku": "DEMO-010", "brand": "Demo Protect", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Phone Case", "service_name": null, "variant_name": "Black", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', '{"overridden": false, "source_type": "base", "source_label": "Base selling price", "price_group_id": null, "net_entitlement": "15.00", "configured_price": "15.00", "final_unit_price": "15.00", "discount_entitlement": "0.00"}'),
	('6e4e2645-d1a7-4b8b-946e-bdd3e3ff8575', '4c9de86c-353a-4b31-b199-d3c40d256105', 1, 'device', 'fc8d4676-0844-4495-950c-841192a96083', '75c0cdea-0aee-4bef-b65f-6ccdeeb0427f', NULL, NULL, 1.0000, 100.00, 100.00, 100.00, '', '{"sku": "DEMO-004", "brand": "Demo Tech", "imeis": [], "serial": "DEMO-SERIAL-004", "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Laptop", "service_name": null, "variant_name": "16 GB / 512 GB", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": "Demo Tech"}', NULL),
	('55bbb94d-e983-4ed6-b964-242406fae4f7', '4c9de86c-353a-4b31-b199-d3c40d256105', 2, 'accessory', '5ccc007f-b81a-4020-982b-cccb45236cd5', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-012", "brand": "Demo Office", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Keyboard", "service_name": null, "variant_name": "English", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('41a029b3-76a6-4e9c-a5cd-9795d7cf6158', '4c9de86c-353a-4b31-b199-d3c40d256105', 3, 'accessory', '20472d0a-00eb-4dbb-8e41-3923be847c80', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-013", "brand": "Demo Office", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Mouse", "service_name": null, "variant_name": "Wireless", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('8a8cc9f1-836d-43b0-99bf-3de76ca7f3d3', 'be5eb40b-b138-4de3-818d-1703e663fa31', 1, 'accessory', '5ccc007f-b81a-4020-982b-cccb45236cd5', NULL, NULL, NULL, 1.0000, 15.00, 10.00, 15.00, '', '{"sku": "DEMO-012", "brand": "Demo Office", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Keyboard", "service_name": null, "variant_name": "English", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', '{"overridden": false, "source_type": "base", "source_label": "Base selling price", "price_group_id": null, "net_entitlement": "15.00", "configured_price": "15.00", "final_unit_price": "15.00", "discount_entitlement": "0.00"}'),
	('4e139dcd-c8aa-4cc7-8be0-3fb4e6aa83d3', '0de433a1-13c4-49e1-b7b9-f733e10530df', 1, 'device', 'c4bd20d4-1938-4c5e-82c3-678af5f14cf5', '32786ae8-89f0-44ad-8519-0fad9bf66b75', NULL, NULL, 1.0000, 100.00, 100.00, 100.00, '', '{"sku": "DEMO-005", "brand": "Demo Wear", "imeis": [], "serial": "DEMO-SERIAL-005", "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Watch", "service_name": null, "variant_name": "Black", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": "Demo Wear"}', NULL),
	('b6680fea-8129-4752-bc3f-cdad08b41897', '0de433a1-13c4-49e1-b7b9-f733e10530df', 2, 'accessory', 'c512f347-8633-4178-90b7-2fbb1ee697a5', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-014", "brand": "Demo Audio", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Speaker", "service_name": null, "variant_name": "Portable", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('007a7409-044c-4bcb-8016-cdd231f501d5', '0de433a1-13c4-49e1-b7b9-f733e10530df', 3, 'accessory', '44d07f4a-9705-4dc7-a47f-b2411de5e56b', NULL, NULL, NULL, 5.0000, 10.00, 10.00, 50.00, '', '{"sku": "DEMO-015", "brand": "Demo Connect", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo USB Hub", "service_name": null, "variant_name": "4 ports", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', NULL),
	('106b86a9-65aa-48ff-aa5f-38979809059f', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 1, 'accessory', 'c512f347-8633-4178-90b7-2fbb1ee697a5', NULL, NULL, NULL, 1.0000, 15.00, 10.00, 15.00, '', '{"sku": "DEMO-014", "brand": "Demo Audio", "imeis": [], "serial": null, "trim_name": null, "attributes": [], "category_id": null, "product_name": "Demo Speaker", "service_name": null, "variant_name": "Portable", "category_name": null, "base_unit_name": null, "base_unit_symbol": null, "stock_precision_class": null, "category_snapshot_source": "captured_at_posting", "serial_manufacturer_scope": null}', '{"overridden": false, "source_type": "base", "source_label": "Base selling price", "price_group_id": null, "net_entitlement": "15.00", "configured_price": "15.00", "final_unit_price": "15.00", "discount_entitlement": "0.00"}');


--
-- Data for Name: document_lot_allocations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_number_series; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.document_number_series VALUES
	('customer_receipt', 'CR', 1),
	('supplier_purchase', 'PO', 5),
	('sale', 'SI', 5);


--
-- Data for Name: document_payment_terms_overrides; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_render_revisions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: document_render_snapshots; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.document_render_snapshots VALUES
	('6f3d4266-e39a-43f2-9d36-c383249eb188', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-001", "brand": "Demo Mobile", "imeis": ["990000000000010"], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Phone Pro", "service_name": null, "variant_name": "256 GB Black", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "device", "net_amount": null, "unit_price": "100.00", "gross_amount": "100.00"}, {"line_no": 2, "identity": {"sku": "DEMO-006", "brand": "Demo Audio", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Earbuds", "service_name": null, "variant_name": "White", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}, {"line_no": 3, "identity": {"sku": "DEMO-007", "brand": "Demo Connect", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo USB-C Cable", "service_name": null, "variant_name": "1 metre", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "200.00", "discount": "0.00", "subtotal": "200.00"}, "currency": "QAR", "customer": {"name": "Doha Demo Electronics", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7", "issued_at": "2026-12-11T05:12:22.909673+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "6f3d4266-e39a-43f2-9d36-c383249eb188", "tax_applied": false, "document_type": "supplier_purchase", "document_number": "KW-PO-00000001", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "200.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:22.890145+00'),
	('6d10372a-0a34-42ed-b857-9266399be1c6', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-006", "brand": "Demo Audio", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Earbuds", "service_name": null, "variant_name": "White", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "accessory", "net_amount": "15.00", "unit_price": "15.00", "gross_amount": "15.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "15.00", "discount": "0.00", "subtotal": "15.00"}, "currency": "QAR", "customer": {"name": "Aisha Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "49b22c4c-a528-4b75-aab5-034260a47959", "issued_at": "2026-12-11T05:12:22.980489+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "6d10372a-0a34-42ed-b857-9266399be1c6", "tax_applied": false, "document_type": "sale", "document_number": "KW-SI-00000001", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "15.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:22.961211+00'),
	('8499e85d-d3ee-49b1-b758-5cafc21c54d3', 1, '{"lines": [], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "5.00", "discount": "0.00", "subtotal": "0.00"}, "currency": "QAR", "customer": {"name": "Aisha Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "49b22c4c-a528-4b75-aab5-034260a47959", "issued_at": "2026-12-11T05:12:23.019716+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "8499e85d-d3ee-49b1-b758-5cafc21c54d3", "tax_applied": false, "document_type": "customer_receipt", "document_number": "KW-CR-00000001", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "0.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.011199+00'),
	('9b11ce96-8457-4b17-b5bd-b674b389a310', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-002", "brand": "Demo Mobile", "imeis": ["990000000000028"], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Phone Lite", "service_name": null, "variant_name": "128 GB Blue", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "device", "net_amount": null, "unit_price": "100.00", "gross_amount": "100.00"}, {"line_no": 2, "identity": {"sku": "DEMO-008", "brand": "Demo Power", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Charger", "service_name": null, "variant_name": "30 W", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}, {"line_no": 3, "identity": {"sku": "DEMO-009", "brand": "Demo Power", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Power Bank", "service_name": null, "variant_name": "10000 mAh", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "200.00", "discount": "0.00", "subtotal": "200.00"}, "currency": "QAR", "customer": {"name": "Gulf Demo Accessories", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "ee738766-966e-4b11-8178-c00e0a9eb503", "issued_at": "2026-12-11T05:12:23.065997+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "9b11ce96-8457-4b17-b5bd-b674b389a310", "tax_applied": false, "document_type": "supplier_purchase", "document_number": "KW-PO-00000002", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "200.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.052006+00'),
	('84570416-41d7-4c48-a55b-2d75cc1942e0', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-008", "brand": "Demo Power", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Charger", "service_name": null, "variant_name": "30 W", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "accessory", "net_amount": "15.00", "unit_price": "15.00", "gross_amount": "15.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "15.00", "discount": "0.00", "subtotal": "15.00"}, "currency": "QAR", "customer": {"name": "Omar Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4", "issued_at": "2026-12-11T05:12:23.102991+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "84570416-41d7-4c48-a55b-2d75cc1942e0", "tax_applied": false, "document_type": "sale", "document_number": "KW-SI-00000002", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "15.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.089061+00'),
	('d3619bcd-c940-4b69-bee6-ffe18a2d38b6', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-003", "brand": "Demo Tech", "imeis": [], "serial": "DEMO-SERIAL-003", "pack_name": null, "pack_symbol": null, "product_name": "Demo Tablet", "service_name": null, "variant_name": "128 GB Grey", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "device", "net_amount": null, "unit_price": "100.00", "gross_amount": "100.00"}, {"line_no": 2, "identity": {"sku": "DEMO-010", "brand": "Demo Protect", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Phone Case", "service_name": null, "variant_name": "Black", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}, {"line_no": 3, "identity": {"sku": "DEMO-011", "brand": "Demo Protect", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Screen Protector", "service_name": null, "variant_name": "Glass", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "200.00", "discount": "0.00", "subtotal": "200.00"}, "currency": "QAR", "customer": {"name": "Pearl Demo Devices", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "1c4515b1-f3e9-447c-baec-4c25dc1022d6", "issued_at": "2026-12-11T05:12:23.13391+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "d3619bcd-c940-4b69-bee6-ffe18a2d38b6", "tax_applied": false, "document_type": "supplier_purchase", "document_number": "KW-PO-00000003", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "200.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.120973+00'),
	('1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-010", "brand": "Demo Protect", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Phone Case", "service_name": null, "variant_name": "Black", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "accessory", "net_amount": "15.00", "unit_price": "15.00", "gross_amount": "15.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "15.00", "discount": "0.00", "subtotal": "15.00"}, "currency": "QAR", "customer": {"name": "Mariam Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "0c0995c9-3b7a-43c8-b04c-2826d35bce5a", "issued_at": "2026-12-11T05:12:23.168698+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "1fe6dae1-fd50-48a5-8405-0bb7cac7358b", "tax_applied": false, "document_type": "sale", "document_number": "KW-SI-00000003", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "15.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.155453+00'),
	('4c9de86c-353a-4b31-b199-d3c40d256105', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-004", "brand": "Demo Tech", "imeis": [], "serial": "DEMO-SERIAL-004", "pack_name": null, "pack_symbol": null, "product_name": "Demo Laptop", "service_name": null, "variant_name": "16 GB / 512 GB", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "device", "net_amount": null, "unit_price": "100.00", "gross_amount": "100.00"}, {"line_no": 2, "identity": {"sku": "DEMO-012", "brand": "Demo Office", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Keyboard", "service_name": null, "variant_name": "English", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}, {"line_no": 3, "identity": {"sku": "DEMO-013", "brand": "Demo Office", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Mouse", "service_name": null, "variant_name": "Wireless", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "200.00", "discount": "0.00", "subtotal": "200.00"}, "currency": "QAR", "customer": {"name": "Lusail Demo Supplies", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "5e70ce3e-e033-48bd-b5ed-452d3b9bba4e", "issued_at": "2026-12-11T05:12:23.196941+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "4c9de86c-353a-4b31-b199-d3c40d256105", "tax_applied": false, "document_type": "supplier_purchase", "document_number": "KW-PO-00000004", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "200.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.184954+00'),
	('be5eb40b-b138-4de3-818d-1703e663fa31', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-012", "brand": "Demo Office", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Keyboard", "service_name": null, "variant_name": "English", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "accessory", "net_amount": "15.00", "unit_price": "15.00", "gross_amount": "15.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "15.00", "discount": "0.00", "subtotal": "15.00"}, "currency": "QAR", "customer": {"name": "Yusuf Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "3cfb086a-c84a-4cdf-a999-d771ae6ee49c", "issued_at": "2026-12-11T05:12:23.235165+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "be5eb40b-b138-4de3-818d-1703e663fa31", "tax_applied": false, "document_type": "sale", "document_number": "KW-SI-00000004", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "15.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.219528+00'),
	('0de433a1-13c4-49e1-b7b9-f733e10530df', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-005", "brand": "Demo Wear", "imeis": [], "serial": "DEMO-SERIAL-005", "pack_name": null, "pack_symbol": null, "product_name": "Demo Watch", "service_name": null, "variant_name": "Black", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "device", "net_amount": null, "unit_price": "100.00", "gross_amount": "100.00"}, {"line_no": 2, "identity": {"sku": "DEMO-014", "brand": "Demo Audio", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Speaker", "service_name": null, "variant_name": "Portable", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}, {"line_no": 3, "identity": {"sku": "DEMO-015", "brand": "Demo Connect", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo USB Hub", "service_name": null, "variant_name": "4 ports", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "5.0000", "line_kind": "accessory", "net_amount": null, "unit_price": "10.00", "gross_amount": "50.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "200.00", "discount": "0.00", "subtotal": "200.00"}, "currency": "QAR", "customer": {"name": "West Bay Demo Trading", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "edf184ec-664b-46d5-8529-84c79079210a", "issued_at": "2026-12-11T05:12:23.269464+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "0de433a1-13c4-49e1-b7b9-f733e10530df", "tax_applied": false, "document_type": "supplier_purchase", "document_number": "KW-PO-00000005", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "200.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.254251+00'),
	('6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 1, '{"lines": [{"line_no": 1, "identity": {"sku": "DEMO-014", "brand": "Demo Audio", "imeis": [], "serial": null, "pack_name": null, "pack_symbol": null, "product_name": "Demo Speaker", "service_name": null, "variant_name": "Portable", "base_unit_name": null, "base_unit_symbol": null, "recorded_at_posting": true, "transaction_quantity": null, "transaction_unit_price": null}, "quantity": "1.0000", "line_kind": "accessory", "net_amount": "15.00", "unit_price": "15.00", "gross_amount": "15.00"}], "terms": {"due_on": "2026-12-11", "provenance": "captured_at_posting", "payment_terms_days": 0}, "issuer": {"name": "Khanect shop", "email": null, "phone": null, "address": null}, "amounts": {"tax": "0.00", "total": "15.00", "discount": "0.00", "subtotal": "15.00"}, "currency": "QAR", "customer": {"name": "Noor Demo", "email": null, "phone": null, "address": null, "legal_name": null, "contact_name": null}, "party_id": "a5f90a5f-785d-4197-a41c-3ddd20ff8ed9", "issued_at": "2026-12-11T05:12:23.308369+00:00", "references": {"linked_document_id": null, "originating_document_id": null}, "tax_status": "not_configured", "document_id": "6c8af3f5-4804-4d58-95e1-5e61b9999a9f", "tax_applied": false, "document_type": "sale", "document_number": "KW-SI-00000005", "contract_version": 1, "snapshot_version": 1, "transaction_date": "2026-12-11", "identity_provenance": "recorded_at_issue", "original_on_account": "15.00", "transaction_date_source": "server_today"}', '2026-12-11 05:12:23.292734+00');


--
-- Data for Name: documents; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.documents VALUES
	('6f3d4266-e39a-43f2-9d36-c383249eb188', 'supplier_purchase', 'posted', 'KW-PO-00000001', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:22.909673+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.890145+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 1, 'server_today', NULL),
	('6d10372a-0a34-42ed-b857-9266399be1c6', 'sale', 'posted', 'KW-SI-00000001', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '49b22c4c-a528-4b75-aab5-034260a47959', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:22.980489+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.961211+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 2, 'server_today', NULL),
	('8499e85d-d3ee-49b1-b758-5cafc21c54d3', 'customer_receipt', 'posted', 'KW-CR-00000001', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '49b22c4c-a528-4b75-aab5-034260a47959', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.019716+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 3, 'server_today', NULL),
	('9b11ce96-8457-4b17-b5bd-b674b389a310', 'supplier_purchase', 'posted', 'KW-PO-00000002', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'ee738766-966e-4b11-8178-c00e0a9eb503', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.065997+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.052006+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 4, 'server_today', NULL),
	('84570416-41d7-4c48-a55b-2d75cc1942e0', 'sale', 'posted', 'KW-SI-00000002', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.102991+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.089061+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 5, 'server_today', NULL),
	('d3619bcd-c940-4b69-bee6-ffe18a2d38b6', 'supplier_purchase', 'posted', 'KW-PO-00000003', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '1c4515b1-f3e9-447c-baec-4c25dc1022d6', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.13391+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.120973+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 6, 'server_today', NULL),
	('1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 'sale', 'posted', 'KW-SI-00000003', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '0c0995c9-3b7a-43c8-b04c-2826d35bce5a', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.168698+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.155453+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 7, 'server_today', NULL),
	('4c9de86c-353a-4b31-b199-d3c40d256105', 'supplier_purchase', 'posted', 'KW-PO-00000004', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.196941+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.184954+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 8, 'server_today', NULL),
	('be5eb40b-b138-4de3-818d-1703e663fa31', 'sale', 'posted', 'KW-SI-00000004', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', '3cfb086a-c84a-4cdf-a999-d771ae6ee49c', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.235165+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.219528+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 9, 'server_today', NULL),
	('0de433a1-13c4-49e1-b7b9-f733e10530df', 'supplier_purchase', 'posted', 'KW-PO-00000005', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'edf184ec-664b-46d5-8529-84c79079210a', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.269464+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.254251+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 10, 'server_today', NULL),
	('6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 'sale', 'posted', 'KW-SI-00000005', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', NULL, NULL, NULL, 'QAR', '', NULL, '2026-12-11 05:12:23.308369+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.292734+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 11, 'server_today', NULL);


--
-- Data for Name: expense_categories; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: expense_document_categories; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: fulfillment_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: fulfillment_record_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: fulfillment_records; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: fulfillment_transition_idempotency; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: idempotency_keys; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.idempotency_keys VALUES
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-purchase-1', '12f6fe0b1e9cb5ad1bfbe81aac033e4c7d2a8458ab2e62b4f3a88e58765c67f5', '914bbf64-b5be-4fa5-bf20-a54828f72f95', '2026-12-11 05:12:22.890145+00', '6f3d4266-e39a-43f2-9d36-c383249eb188'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-sale-1', '52561360ff0239121d6683f55a234a44b6d6ee11c2000d1230a104ac0c128a63', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', '2026-12-11 05:12:22.961211+00', '6d10372a-0a34-42ed-b857-9266399be1c6'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-receipt-1', '9c711fa337639e508a6510356fc72dc5c4ac1575e6c8fff3c54d2aab03a9b54e', 'ba0784f8-ed84-49c7-9150-d39f110bae9c', '2026-12-11 05:12:23.011199+00', '8499e85d-d3ee-49b1-b758-5cafc21c54d3'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-purchase-2', '4c67253ec69cedc0518c53e68100e17a1535265280529f3ac103aecbf8deaf5a', '10984c2f-7588-4e1a-b431-77ad84eca576', '2026-12-11 05:12:23.052006+00', '9b11ce96-8457-4b17-b5bd-b674b389a310'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-sale-2', 'afbb0508b09f48e083e889f2ae03c5703fe4492d0c0bbdfc1bcc1257133b98e9', 'ada4056a-3398-49fb-9d1f-8ae289338089', '2026-12-11 05:12:23.089061+00', '84570416-41d7-4c48-a55b-2d75cc1942e0'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-purchase-3', '5f90474db38749e7c0445b6c56f0a1f5963d4e0ef299cfeea96c7dff690a4595', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', '2026-12-11 05:12:23.120973+00', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-sale-3', '410370de172460056093ef3d9e97be69b929e02f51c799e829c56de39d53d57b', '2c0df143-14f1-49bc-bb94-c5936f3d806a', '2026-12-11 05:12:23.155453+00', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-purchase-4', '885cc0229f8ff4744d904a1981d88c7e935eca154f30e6c4c51c95460f4da232', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', '2026-12-11 05:12:23.184954+00', '4c9de86c-353a-4b31-b199-d3c40d256105'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-sale-4', '743a745a83fba675faf916f512067c07fbbad2c5c04c7021b209caee4bfb7c66', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', '2026-12-11 05:12:23.219528+00', 'be5eb40b-b138-4de3-818d-1703e663fa31'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-purchase-5', '3668800b6928352e717d99af60a2f2466f37f1626548e208d5d8fc1fc7b08451', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', '2026-12-11 05:12:23.254251+00', '0de433a1-13c4-49e1-b7b9-f733e10530df'),
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'demo-workflow-sale-5', '103c618ef1a7a1c46d35c2b34cd3d1de61e6a06be5bda8ba7eaf93565490a688', '55b1290c-1aec-4cec-8264-0f66320883b5', '2026-12-11 05:12:23.292734+00', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f');


--
-- Data for Name: inventory_adjustment_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_adjustments; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_locations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.inventory_locations VALUES
	('loc_current_shop', 'MAIN', 'Current shop', true, '2026-12-11 05:12:19.407675+00', '2026-12-11 05:12:19.407675+00', NULL, NULL),
	('loc_transit', 'TRANSIT', 'In transit', true, '2026-12-11 05:12:19.504697+00', '2026-12-11 05:12:19.504697+00', NULL, NULL);


--
-- Data for Name: inventory_lot_attributions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_lot_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_lots; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_transfer_actions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_transfer_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: inventory_transfers; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: invoice_drafts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: invoice_payment_reminders; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: invoice_share_links; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: journal_lines; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.journal_lines VALUES
	('1982449d-4c5d-4538-a2eb-a98d2b54c727', '914bbf64-b5be-4fa5-bf20-a54828f72f95', 1, 'acct-1200', NULL, 100.00, 0.00, 'device'),
	('fe629482-8353-4ddc-8a8d-a73874dc564d', '914bbf64-b5be-4fa5-bf20-a54828f72f95', 2, 'acct-1210', NULL, 100.00, 0.00, 'accessory'),
	('65552502-a787-4253-b0af-2fe5e5ad21e3', '914bbf64-b5be-4fa5-bf20-a54828f72f95', 3, 'acct-2000', '5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', 0.00, 200.00, 'on_account'),
	('7795035e-026a-4277-acec-417a6359b40d', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', 1, 'acct-5010', NULL, 10.00, 0.00, 'accessory cogs'),
	('2615bd2d-ee7a-4547-b42e-59c81d13ac74', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', 2, 'acct-1210', NULL, 0.00, 10.00, 'accessory cogs'),
	('375ab6a3-7c32-4f77-ba20-450c5c56ff47', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', 3, 'acct-1100', '49b22c4c-a528-4b75-aab5-034260a47959', 15.00, 0.00, 'on_account'),
	('70e38fcc-9f43-4a5d-ab9b-2b5e75b88239', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', 4, 'acct-4010', NULL, 0.00, 15.00, 'accessory'),
	('e5b2cc6a-b9c9-41fc-b7a1-8af28671f34d', 'ba0784f8-ed84-49c7-9150-d39f110bae9c', 1, 'acct-1010', NULL, 5.00, 0.00, 'bank_transfer'),
	('a51dcb9e-e3c9-4647-8fa8-83083fdab7e2', 'ba0784f8-ed84-49c7-9150-d39f110bae9c', 2, 'acct-1100', '49b22c4c-a528-4b75-aab5-034260a47959', 0.00, 5.00, 'customer_receipt'),
	('c718f62b-58d7-4dd6-b645-2933333b1365', '10984c2f-7588-4e1a-b431-77ad84eca576', 1, 'acct-1200', NULL, 100.00, 0.00, 'device'),
	('16da0d4c-ab6d-4995-9dac-bc6d1738506e', '10984c2f-7588-4e1a-b431-77ad84eca576', 2, 'acct-1210', NULL, 100.00, 0.00, 'accessory'),
	('bad954c4-55ad-4222-947c-d67018fd51a2', '10984c2f-7588-4e1a-b431-77ad84eca576', 3, 'acct-2000', 'ee738766-966e-4b11-8178-c00e0a9eb503', 0.00, 200.00, 'on_account'),
	('8f29910e-0786-4b7d-aa4e-9e358f5f711e', 'ada4056a-3398-49fb-9d1f-8ae289338089', 1, 'acct-5010', NULL, 10.00, 0.00, 'accessory cogs'),
	('3ffd0184-dce0-4391-b310-a1add0a8b1df', 'ada4056a-3398-49fb-9d1f-8ae289338089', 2, 'acct-1210', NULL, 0.00, 10.00, 'accessory cogs'),
	('0c3f7dd6-dbad-4240-a57b-122c233177a2', 'ada4056a-3398-49fb-9d1f-8ae289338089', 3, 'acct-1100', 'af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', 15.00, 0.00, 'on_account'),
	('dc3e4f60-4777-4c41-904c-5236938f2cf4', 'ada4056a-3398-49fb-9d1f-8ae289338089', 4, 'acct-4010', NULL, 0.00, 15.00, 'accessory'),
	('051585da-0f21-4926-9d77-90a0e6f9958a', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', 1, 'acct-1200', NULL, 100.00, 0.00, 'device'),
	('08389551-b9a7-45cb-9761-f3b287dc6d18', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', 2, 'acct-1210', NULL, 100.00, 0.00, 'accessory'),
	('79a59758-18a3-4882-b36d-508a8fa6a4de', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', 3, 'acct-2000', '1c4515b1-f3e9-447c-baec-4c25dc1022d6', 0.00, 200.00, 'on_account'),
	('5fe1ccd7-af40-44be-bdb8-b934a7a9e612', '2c0df143-14f1-49bc-bb94-c5936f3d806a', 1, 'acct-5010', NULL, 10.00, 0.00, 'accessory cogs'),
	('a6340055-3039-4968-9b52-61e63ddf7cba', '2c0df143-14f1-49bc-bb94-c5936f3d806a', 2, 'acct-1210', NULL, 0.00, 10.00, 'accessory cogs'),
	('be1c32cc-f728-4199-aee1-561e8dedd573', '2c0df143-14f1-49bc-bb94-c5936f3d806a', 3, 'acct-1100', '0c0995c9-3b7a-43c8-b04c-2826d35bce5a', 15.00, 0.00, 'on_account'),
	('56102fb1-b5c8-4f13-b68f-6e9ffa81831f', '2c0df143-14f1-49bc-bb94-c5936f3d806a', 4, 'acct-4010', NULL, 0.00, 15.00, 'accessory'),
	('87bb27b7-ba5d-4b5f-9fad-59751f030606', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', 1, 'acct-1200', NULL, 100.00, 0.00, 'device'),
	('e8256c35-f757-4a63-af86-16d870f63bbe', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', 2, 'acct-1210', NULL, 100.00, 0.00, 'accessory'),
	('1e991d2c-558c-4ba8-8efc-1dc1d8375954', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', 3, 'acct-2000', '5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', 0.00, 200.00, 'on_account'),
	('569c00a1-332a-4855-a2f1-2caed1b221c0', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', 1, 'acct-5010', NULL, 10.00, 0.00, 'accessory cogs'),
	('ed6d6e9c-1cad-4d73-b4eb-2c0ab780a59c', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', 2, 'acct-1210', NULL, 0.00, 10.00, 'accessory cogs'),
	('36a90a35-0e9f-43bd-9080-f440779804df', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', 3, 'acct-1100', '3cfb086a-c84a-4cdf-a999-d771ae6ee49c', 15.00, 0.00, 'on_account'),
	('33f555ae-4390-4c59-943b-2df532517425', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', 4, 'acct-4010', NULL, 0.00, 15.00, 'accessory'),
	('36d7d34d-3e0d-4cba-b77b-67e1385da502', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', 1, 'acct-1200', NULL, 100.00, 0.00, 'device'),
	('36e044ce-e736-4bba-b089-76bc4d0642b4', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', 2, 'acct-1210', NULL, 100.00, 0.00, 'accessory'),
	('a2802054-d73c-4114-9945-080f053dfada', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', 3, 'acct-2000', 'edf184ec-664b-46d5-8529-84c79079210a', 0.00, 200.00, 'on_account'),
	('3499c8ee-66e8-4c15-b5f0-af001ba3ca9b', '55b1290c-1aec-4cec-8264-0f66320883b5', 1, 'acct-5010', NULL, 10.00, 0.00, 'accessory cogs'),
	('e72e7778-6ae7-49bd-bbbc-63f22ed83aa5', '55b1290c-1aec-4cec-8264-0f66320883b5', 2, 'acct-1210', NULL, 0.00, 10.00, 'accessory cogs'),
	('174a6816-e225-4de3-af96-4e0287aaffda', '55b1290c-1aec-4cec-8264-0f66320883b5', 3, 'acct-1100', 'a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', 15.00, 0.00, 'on_account'),
	('a822b604-778d-49a6-9a4b-2c88e123ec37', '55b1290c-1aec-4cec-8264-0f66320883b5', 4, 'acct-4010', NULL, 0.00, 15.00, 'accessory');


--
-- Data for Name: journals; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.journals VALUES
	('914bbf64-b5be-4fa5-bf20-a54828f72f95', '6f3d4266-e39a-43f2-9d36-c383249eb188', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'supplier_purchase', '', NULL, '2026-12-11 05:12:22.909673+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 1, 'server_today'),
	('adae23f7-0c89-4909-b285-ed865f2aa0b7', '6d10372a-0a34-42ed-b857-9266399be1c6', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'sale', '', NULL, '2026-12-11 05:12:22.980489+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 2, 'server_today'),
	('ba0784f8-ed84-49c7-9150-d39f110bae9c', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'customer_receipt', '', NULL, '2026-12-11 05:12:23.019716+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 3, 'server_today'),
	('10984c2f-7588-4e1a-b431-77ad84eca576', '9b11ce96-8457-4b17-b5bd-b674b389a310', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'supplier_purchase', '', NULL, '2026-12-11 05:12:23.065997+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 4, 'server_today'),
	('ada4056a-3398-49fb-9d1f-8ae289338089', '84570416-41d7-4c48-a55b-2d75cc1942e0', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'sale', '', NULL, '2026-12-11 05:12:23.102991+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 5, 'server_today'),
	('0ada0e9b-91cb-44c0-a806-aac39ed2f301', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'supplier_purchase', '', NULL, '2026-12-11 05:12:23.13391+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 6, 'server_today'),
	('2c0df143-14f1-49bc-bb94-c5936f3d806a', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'sale', '', NULL, '2026-12-11 05:12:23.168698+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 7, 'server_today'),
	('8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', '4c9de86c-353a-4b31-b199-d3c40d256105', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'supplier_purchase', '', NULL, '2026-12-11 05:12:23.196941+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 8, 'server_today'),
	('a9b5cef1-fe07-40a8-be36-1ce28c566442', 'be5eb40b-b138-4de3-818d-1703e663fa31', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'sale', '', NULL, '2026-12-11 05:12:23.235165+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 9, 'server_today'),
	('d7538657-47e2-4d29-b4e3-5d6dc4fb84f2', '0de433a1-13c4-49e1-b7b9-f733e10530df', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'supplier_purchase', '', NULL, '2026-12-11 05:12:23.269464+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 10, 'server_today'),
	('55b1290c-1aec-4cec-8264-0f66320883b5', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', 'cb697a2d-6d18-48e6-a637-d2b4d762965d', 'sale', '', NULL, '2026-12-11 05:12:23.308369+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11', 11, 'server_today');


--
-- Data for Name: kitchen_ticket_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: kitchen_tickets; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: label_printer_rolls; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: label_printers; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: login_throttle; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: option_choices; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: option_groups; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: parties; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.parties VALUES
	('49b22c4c-a528-4b75-aab5-034260a47959', 'Aisha Demo', true, false, 'Fictional sandbox customer', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', 'Omar Demo', true, false, 'Fictional sandbox customer', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('0c0995c9-3b7a-43c8-b04c-2826d35bce5a', 'Mariam Demo', true, false, 'Fictional sandbox customer', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('3cfb086a-c84a-4cdf-a999-d771ae6ee49c', 'Yusuf Demo', true, false, 'Fictional sandbox customer', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', 'Noor Demo', true, false, 'Fictional sandbox customer', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', 'Doha Demo Electronics', false, true, 'Fictional sandbox supplier', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('ee738766-966e-4b11-8178-c00e0a9eb503', 'Gulf Demo Accessories', false, true, 'Fictional sandbox supplier', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('1c4515b1-f3e9-447c-baec-4c25dc1022d6', 'Pearl Demo Devices', false, true, 'Fictional sandbox supplier', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', 'Lusail Demo Supplies', false, true, 'Fictional sandbox supplier', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	('edf184ec-664b-46d5-8529-84c79079210a', 'West Bay Demo Trading', false, true, 'Fictional sandbox supplier', true, '2026-12-11 05:12:22.684217+00', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, NULL, NULL, NULL, '', '', 'import', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);


--
-- Data for Name: party_avatars; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: party_import_commits; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.party_import_commits VALUES
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sandbox-demo-parties-402a600e44c42a6db8882cef', '402a600e44c42a6db8882cef706def62b89871e603e54fa1f4770693f5d0183b', '{"replayed": false, "parties_created": 10}', '2026-12-11 05:12:22.684217+00');


--
-- Data for Name: party_notes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pos_held_carts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: pos_quick_keys; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: price_group_prices; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: price_groups; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: product_images; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: product_option_groups; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: product_trims; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: products; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.products VALUES
	('2d2e0f18-1565-41fd-93af-ca4e2d20e978', 'Demo Phone Pro', 'Demo Mobile', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '0fb4e38b-f307-48b8-a35f-47cbe8152d89', NULL, 'none', false),
	('c3a76069-850c-4f5e-8e05-67922db26502', 'Demo Phone Lite', 'Demo Mobile', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '0fb4e38b-f307-48b8-a35f-47cbe8152d89', NULL, 'none', false),
	('a2236ace-19e2-415f-b6ff-cc819a8f4ce7', 'Demo Tablet', 'Demo Tech', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '8ee98d09-5a93-42fe-9e39-4e91d5b3dd0b', NULL, 'none', false),
	('00b3387e-a041-43db-98e7-c5e6a68d55be', 'Demo Laptop', 'Demo Tech', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '8ee98d09-5a93-42fe-9e39-4e91d5b3dd0b', NULL, 'none', false),
	('f3a6fd86-be2e-4bb0-8ff7-bf405c25a071', 'Demo Watch', 'Demo Wear', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '70448ee2-f253-4883-a117-e2ce5ddd618b', NULL, 'none', false),
	('e4d35056-f015-44f1-8816-99f5405643ca', 'Demo Earbuds', 'Demo Audio', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '99faa694-261d-4904-bc31-1be2d8dbfa08', NULL, 'none', false),
	('d209c579-1285-4277-9bc2-454fa0752535', 'Demo USB-C Cable', 'Demo Connect', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '490377ad-db74-4bb6-9c4d-8e3e992a3c2c', NULL, 'none', false),
	('b100b1dd-df52-45c2-bc0c-26d098ac28b7', 'Demo Charger', 'Demo Power', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '3113185d-3ba3-4169-861e-9671b5bf0b2e', NULL, 'none', false),
	('b23aac99-b93d-4b6a-95c9-d8c198ec4b80', 'Demo Power Bank', 'Demo Power', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '3113185d-3ba3-4169-861e-9671b5bf0b2e', NULL, 'none', false),
	('1f144381-150e-452e-a2a3-b3b9de68d90b', 'Demo Phone Case', 'Demo Protect', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '2f57903c-3e5e-4a8e-bc18-47f4598b4371', NULL, 'none', false),
	('2104f974-cf00-4e9a-aa1a-dc0df3f4d58d', 'Demo Screen Protector', 'Demo Protect', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '2f57903c-3e5e-4a8e-bc18-47f4598b4371', NULL, 'none', false),
	('c8f9f040-6ca5-421d-bd5a-802621c7a6d9', 'Demo Keyboard', 'Demo Office', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', 'e33f04c6-588a-444e-8e0c-99664055b98b', NULL, 'none', false),
	('5646daa6-a003-43b2-b7e4-7b45a6719a6f', 'Demo Mouse', 'Demo Office', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', 'e33f04c6-588a-444e-8e0c-99664055b98b', NULL, 'none', false),
	('02f4eb7a-8fa3-4236-b984-fa5a23e85d48', 'Demo Speaker', 'Demo Audio', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '99faa694-261d-4904-bc31-1be2d8dbfa08', NULL, 'none', false),
	('7d3d79f7-4607-4707-b7d7-ec92af43bc22', 'Demo USB Hub', 'Demo Connect', '', true, '2026-12-11 05:12:22.71687+00', '2026-12-11 05:12:22.71687+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '[]', '490377ad-db74-4bb6-9c4d-8e3e992a3c2c', NULL, 'none', false);


--
-- Data for Name: promotion_category_eligibilities; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: promotion_customer_group_eligibilities; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: promotion_item_eligibilities; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: promotions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchase_order_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchase_order_receipt_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchase_order_receipts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: purchase_orders; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: quote_approval_receipts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: quote_decline_receipts; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: quote_mutation_requests; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: quote_resource_grants; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: quote_revisions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: recipe_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: record_stamps; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.record_stamps VALUES
	('party', '49b22c4c-a528-4b75-aab5-034260a47959', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', 'af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', '0c0995c9-3b7a-43c8-b04c-2826d35bce5a', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', '3cfb086a-c84a-4cdf-a999-d771ae6ee49c', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', 'a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', '5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', 'ee738766-966e-4b11-8178-c00e0a9eb503', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', '1c4515b1-f3e9-447c-baec-4c25dc1022d6', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', '5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('party', 'edf184ec-664b-46d5-8529-84c79079210a', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.684217+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', '2026-12-11 05:12:22.772957+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.772957+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', '2026-12-11 05:12:22.785511+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.785511+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '48da7831-61e4-4aa2-ba1a-c0eb54c969f3', '2026-12-11 05:12:22.79366+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.79366+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'fc8d4676-0844-4495-950c-841192a96083', '2026-12-11 05:12:22.801309+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.801309+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'c4bd20d4-1938-4c5e-82c3-678af5f14cf5', '2026-12-11 05:12:22.808792+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.808792+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', '2026-12-11 05:12:22.816494+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.816494+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'c4f132bd-2d68-4502-89bd-4f2d4c2e481d', '2026-12-11 05:12:22.824194+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.824194+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', '2026-12-11 05:12:22.832012+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.832012+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '7f32ea07-a711-439f-862b-225549c2ae81', '2026-12-11 05:12:22.839349+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.839349+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '1d947a73-5926-46f7-846f-8ccbc011548e', '2026-12-11 05:12:22.847019+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.847019+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '7a44df11-de7d-497e-8a0e-f0e87e3918e0', '2026-12-11 05:12:22.854588+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.854588+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '5ccc007f-b81a-4020-982b-cccb45236cd5', '2026-12-11 05:12:22.861817+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.861817+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '20472d0a-00eb-4dbb-8e41-3923be847c80', '2026-12-11 05:12:22.869418+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.869418+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', 'c512f347-8633-4178-90b7-2fbb1ee697a5', '2026-12-11 05:12:22.876999+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.876999+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('variant', '44d07f4a-9705-4dc7-a47f-b2411de5e56b', '2026-12-11 05:12:22.884434+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.884434+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '6f3d4266-e39a-43f2-9d36-c383249eb188', '2026-12-11 05:12:22.890145+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.890145+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '6d10372a-0a34-42ed-b857-9266399be1c6', '2026-12-11 05:12:22.961211+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.961211+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '9b11ce96-8457-4b17-b5bd-b674b389a310', '2026-12-11 05:12:23.052006+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.052006+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '84570416-41d7-4c48-a55b-2d75cc1942e0', '2026-12-11 05:12:23.089061+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.089061+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '2026-12-11 05:12:23.120973+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.120973+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', '2026-12-11 05:12:23.155453+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.155453+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '4c9de86c-353a-4b31-b199-d3c40d256105', '2026-12-11 05:12:23.184954+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.184954+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', 'be5eb40b-b138-4de3-818d-1703e663fa31', '2026-12-11 05:12:23.219528+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.219528+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '0de433a1-13c4-49e1-b7b9-f733e10530df', '2026-12-11 05:12:23.254251+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.254251+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7'),
	('document', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', '2026-12-11 05:12:23.292734+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.292734+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7');


--
-- Data for Name: recorded_settlements; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.recorded_settlements VALUES
	('72fb13b3-e006-41f3-a0b7-279d339d7178', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', 'bank_transfer', 5.00, NULL, '', '2026-12-11 05:12:23.011199+00', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', NULL, '2026-12-11', 3, 'server_today');


--
-- Data for Name: sale_credit_note_commands; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sale_credit_note_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sale_credit_notes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_channels; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_order_reservations; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_work_fulfillment_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_work_fulfillments; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_work_items; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sales_work_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: service_order_counters; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: services; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: sessions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.sessions VALUES
	('c8c174cd-43ef-42d1-89df-5021b53cf3f5', '7dc92e2db5cdfbd59f5df91bb16a73dd9a66447bd1a6f9595deb22efdf4b5234', 'TNeiPwXz5BUE3n2NIcgr1zP4AcbwAwnKY2EjNG_6-fQ', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:22.636383+00', '2026-12-11 17:12:22.640194+00', NULL, '2026-12-11 05:12:22.636383+00', 'Python-urllib/3.15'),
	('e62d54c4-d882-44c5-b495-ec5228b02132', '01d603b09607b174cc9690d60543ed1329093bbd78e3036633e145b48e08caa3', 'C7OblUfW_UT7xjZWEul5e8gCXH15hXkxemL6XW7QUFc', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', '2026-12-11 05:12:23.67772+00', '2026-12-11 17:12:23.681087+00', NULL, '2026-12-11 05:12:23.67772+00', 'Python-urllib/3.15');


--
-- Data for Name: shop_settings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.shop_settings VALUES
	(1, 'Khanect shop', 'QAR', 2, 'half_up_away', 'not_configured', false, false, false, true, 'specific_identification', 'moving_weighted_average', 'provisional_review_before_business_use', false, false, '', NULL, '2026-12-11 05:12:19.863165+00', NULL, 'electronics', true, true, true, true, 'loc_current_shop', false, 30, 1, NULL, NULL, NULL, NULL, 'simple', 'a4', NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, 'QA', 'Asia/Qatar', false, false, NULL, true);


--
-- Data for Name: staff_permission_overrides; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: stock_cost_events; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.stock_cost_events VALUES
	('4b7d2ec1-4278-4289-8290-a76fe0b77a0e', '2026-12-11 05:12:22.909673+00', '43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', '19390d03-56a3-43a6-afad-3c0462601bfe', 1.0000, 100.00, 100.00, 'receipt', '6f3d4266-e39a-43f2-9d36-c383249eb188', '914bbf64-b5be-4fa5-bf20-a54828f72f95', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 1, '2026-12-11', 1, 'server_today'),
	('88f9b166-1900-4be9-960f-1ce48ea1c1c9', '2026-12-11 05:12:22.909673+00', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', NULL, 5.0000, 10.00, 50.00, 'receipt', '6f3d4266-e39a-43f2-9d36-c383249eb188', '914bbf64-b5be-4fa5-bf20-a54828f72f95', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 2, '2026-12-11', 1, 'server_today'),
	('5b69b67c-3f8a-4d37-acf0-cf2ad1957eb6', '2026-12-11 05:12:22.909673+00', 'c4f132bd-2d68-4502-89bd-4f2d4c2e481d', NULL, 5.0000, 10.00, 50.00, 'receipt', '6f3d4266-e39a-43f2-9d36-c383249eb188', '914bbf64-b5be-4fa5-bf20-a54828f72f95', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 3, '2026-12-11', 1, 'server_today'),
	('0ec426d0-cf72-449d-8adc-d5f742f4d452', '2026-12-11 05:12:22.980489+00', 'f1ffd02e-eb1c-4a7b-b342-0269df677c29', NULL, -1.0000, 10.00, -10.00, 'sale', '6d10372a-0a34-42ed-b857-9266399be1c6', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 4, '2026-12-11', 2, 'server_today'),
	('5169bf53-4fa6-4794-9597-aa439552bf05', '2026-12-11 05:12:23.065997+00', 'aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', 'e2b0c89d-4664-478b-a3d8-2ccf29b33dd0', 1.0000, 100.00, 100.00, 'receipt', '9b11ce96-8457-4b17-b5bd-b674b389a310', '10984c2f-7588-4e1a-b431-77ad84eca576', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 5, '2026-12-11', 4, 'server_today'),
	('05e90ece-a794-4273-8bd7-65681ffd2621', '2026-12-11 05:12:23.065997+00', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', NULL, 5.0000, 10.00, 50.00, 'receipt', '9b11ce96-8457-4b17-b5bd-b674b389a310', '10984c2f-7588-4e1a-b431-77ad84eca576', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 6, '2026-12-11', 4, 'server_today'),
	('a075a62f-9a45-43bd-971b-b1aaefcad0a7', '2026-12-11 05:12:23.065997+00', '7f32ea07-a711-439f-862b-225549c2ae81', NULL, 5.0000, 10.00, 50.00, 'receipt', '9b11ce96-8457-4b17-b5bd-b674b389a310', '10984c2f-7588-4e1a-b431-77ad84eca576', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 7, '2026-12-11', 4, 'server_today'),
	('b8813267-75c5-43d0-8825-c099d4a7abf5', '2026-12-11 05:12:23.102991+00', '271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', NULL, -1.0000, 10.00, -10.00, 'sale', '84570416-41d7-4c48-a55b-2d75cc1942e0', 'ada4056a-3398-49fb-9d1f-8ae289338089', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 8, '2026-12-11', 5, 'server_today'),
	('33da7db9-ef7e-453e-a72f-bc9bb2820c7d', '2026-12-11 05:12:23.13391+00', '48da7831-61e4-4aa2-ba1a-c0eb54c969f3', '3d4bc90b-f2e2-4753-a080-e6966b55bbfb', 1.0000, 100.00, 100.00, 'receipt', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 9, '2026-12-11', 6, 'server_today'),
	('6488d9d7-d777-460f-adcb-2131f5c9e0ea', '2026-12-11 05:12:23.13391+00', '1d947a73-5926-46f7-846f-8ccbc011548e', NULL, 5.0000, 10.00, 50.00, 'receipt', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 10, '2026-12-11', 6, 'server_today'),
	('e7a572de-d100-4ba1-b189-0cbee144280c', '2026-12-11 05:12:23.13391+00', '7a44df11-de7d-497e-8a0e-f0e87e3918e0', NULL, 5.0000, 10.00, 50.00, 'receipt', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 11, '2026-12-11', 6, 'server_today'),
	('4b306d45-eb87-4603-a4d0-24b77166ba9a', '2026-12-11 05:12:23.168698+00', '1d947a73-5926-46f7-846f-8ccbc011548e', NULL, -1.0000, 10.00, -10.00, 'sale', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', '2c0df143-14f1-49bc-bb94-c5936f3d806a', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 12, '2026-12-11', 7, 'server_today'),
	('e7cb9253-6662-4b03-b472-2a763ccc6a4f', '2026-12-11 05:12:23.196941+00', 'fc8d4676-0844-4495-950c-841192a96083', '75c0cdea-0aee-4bef-b65f-6ccdeeb0427f', 1.0000, 100.00, 100.00, 'receipt', '4c9de86c-353a-4b31-b199-d3c40d256105', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 13, '2026-12-11', 8, 'server_today'),
	('33fde2b0-4840-4d8c-9ccf-3755717deb29', '2026-12-11 05:12:23.196941+00', '5ccc007f-b81a-4020-982b-cccb45236cd5', NULL, 5.0000, 10.00, 50.00, 'receipt', '4c9de86c-353a-4b31-b199-d3c40d256105', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 14, '2026-12-11', 8, 'server_today'),
	('faed86a5-6828-4a9d-a8ff-4a37f0608fde', '2026-12-11 05:12:23.196941+00', '20472d0a-00eb-4dbb-8e41-3923be847c80', NULL, 5.0000, 10.00, 50.00, 'receipt', '4c9de86c-353a-4b31-b199-d3c40d256105', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 15, '2026-12-11', 8, 'server_today'),
	('c12329bc-52f1-47ee-a94c-908596ff8660', '2026-12-11 05:12:23.235165+00', '5ccc007f-b81a-4020-982b-cccb45236cd5', NULL, -1.0000, 10.00, -10.00, 'sale', 'be5eb40b-b138-4de3-818d-1703e663fa31', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 16, '2026-12-11', 9, 'server_today'),
	('5b7077f1-ded8-48e0-8827-d0ec25fee323', '2026-12-11 05:12:23.269464+00', 'c4bd20d4-1938-4c5e-82c3-678af5f14cf5', '32786ae8-89f0-44ad-8519-0fad9bf66b75', 1.0000, 100.00, 100.00, 'receipt', '0de433a1-13c4-49e1-b7b9-f733e10530df', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 17, '2026-12-11', 10, 'server_today'),
	('9c703521-a6be-45c4-9da4-cbcd9b50c8f4', '2026-12-11 05:12:23.269464+00', 'c512f347-8633-4178-90b7-2fbb1ee697a5', NULL, 5.0000, 10.00, 50.00, 'receipt', '0de433a1-13c4-49e1-b7b9-f733e10530df', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 18, '2026-12-11', 10, 'server_today'),
	('09bb39d3-ab6e-47cc-9cc4-d606142f4902', '2026-12-11 05:12:23.269464+00', '44d07f4a-9705-4dc7-a47f-b2411de5e56b', NULL, 5.0000, 10.00, 50.00, 'receipt', '0de433a1-13c4-49e1-b7b9-f733e10530df', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 19, '2026-12-11', 10, 'server_today'),
	('738f9ed1-9616-42ee-89be-75eadf314771', '2026-12-11 05:12:23.308369+00', 'c512f347-8633-4178-90b7-2fbb1ee697a5', NULL, -1.0000, 10.00, -10.00, 'sale', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', '55b1290c-1aec-4cec-8264-0f66320883b5', '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'loc_current_shop', 'captured_current_shop', 20, '2026-12-11', 11, 'server_today');


--
-- Data for Name: stocktake_count_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: stocktake_expected_lines; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: stocktake_sessions; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: stocktake_surplus_costs; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: subledger_entries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.subledger_entries VALUES
	('30269887-86a2-4d7b-a414-2f5bce8b8658', '5d275f78-6a2f-45b6-b7f2-dfb6247b4ff7', 'payable', '6f3d4266-e39a-43f2-9d36-c383249eb188', '914bbf64-b5be-4fa5-bf20-a54828f72f95', 200.00, 200.00, '2026-12-11 05:12:22.890145+00', 0, '2026-12-11', 'captured_at_posting'),
	('f5080f0e-b45b-414c-98be-aba48e043c45', '49b22c4c-a528-4b75-aab5-034260a47959', 'receivable', '8499e85d-d3ee-49b1-b758-5cafc21c54d3', 'ba0784f8-ed84-49c7-9150-d39f110bae9c', -5.00, 0.00, '2026-12-11 05:12:23.011199+00', 0, '2026-12-11', 'captured_at_posting'),
	('86f6f71c-b0ff-4e3d-b0ed-9d7ab76c94f4', '49b22c4c-a528-4b75-aab5-034260a47959', 'receivable', '6d10372a-0a34-42ed-b857-9266399be1c6', 'adae23f7-0c89-4909-b285-ed865f2aa0b7', 15.00, 10.00, '2026-12-11 05:12:22.961211+00', 0, '2026-12-11', 'captured_at_posting'),
	('c57b73f6-9bb0-4aec-99e7-be2792660fa2', 'ee738766-966e-4b11-8178-c00e0a9eb503', 'payable', '9b11ce96-8457-4b17-b5bd-b674b389a310', '10984c2f-7588-4e1a-b431-77ad84eca576', 200.00, 200.00, '2026-12-11 05:12:23.052006+00', 0, '2026-12-11', 'captured_at_posting'),
	('80f876b8-b377-45b0-bc66-8d92f5b114d8', 'af0d1dc0-9611-4cb6-9b04-b0469ec6b3e4', 'receivable', '84570416-41d7-4c48-a55b-2d75cc1942e0', 'ada4056a-3398-49fb-9d1f-8ae289338089', 15.00, 15.00, '2026-12-11 05:12:23.089061+00', 0, '2026-12-11', 'captured_at_posting'),
	('abdfddb0-d4df-4df4-b6aa-2d021f1abae8', '1c4515b1-f3e9-447c-baec-4c25dc1022d6', 'payable', 'd3619bcd-c940-4b69-bee6-ffe18a2d38b6', '0ada0e9b-91cb-44c0-a806-aac39ed2f301', 200.00, 200.00, '2026-12-11 05:12:23.120973+00', 0, '2026-12-11', 'captured_at_posting'),
	('4e42b4af-8303-4f43-b383-e72328ed3908', '0c0995c9-3b7a-43c8-b04c-2826d35bce5a', 'receivable', '1fe6dae1-fd50-48a5-8405-0bb7cac7358b', '2c0df143-14f1-49bc-bb94-c5936f3d806a', 15.00, 15.00, '2026-12-11 05:12:23.155453+00', 0, '2026-12-11', 'captured_at_posting'),
	('d7b43358-eff7-43de-8ba9-bfb0de667d5c', '5e70ce3e-e033-48bd-b5ed-452d3b9bba4e', 'payable', '4c9de86c-353a-4b31-b199-d3c40d256105', '8d844cdd-2e2a-403f-b0e3-7ac06b84f2a9', 200.00, 200.00, '2026-12-11 05:12:23.184954+00', 0, '2026-12-11', 'captured_at_posting'),
	('efb657a4-ebb5-4293-88c6-30cb12b56dc9', '3cfb086a-c84a-4cdf-a999-d771ae6ee49c', 'receivable', 'be5eb40b-b138-4de3-818d-1703e663fa31', 'a9b5cef1-fe07-40a8-be36-1ce28c566442', 15.00, 15.00, '2026-12-11 05:12:23.219528+00', 0, '2026-12-11', 'captured_at_posting'),
	('0e2a90d6-0009-48c4-a278-b4496e0e524d', 'edf184ec-664b-46d5-8529-84c79079210a', 'payable', '0de433a1-13c4-49e1-b7b9-f733e10530df', 'd7538657-47e2-4d29-b4e3-5d6dc4fb84f2', 200.00, 200.00, '2026-12-11 05:12:23.254251+00', 0, '2026-12-11', 'captured_at_posting'),
	('3af7a938-74be-4014-9edd-f0fca407cca1', 'a5f90a5f-785d-4197-a41c-3ddd20ff8ed9', 'receivable', '6c8af3f5-4804-4d58-95e1-5e61b9999a9f', '55b1290c-1aec-4cec-8264-0f66320883b5', 15.00, 15.00, '2026-12-11 05:12:23.292734+00', 0, '2026-12-11', 'captured_at_posting');


--
-- Data for Name: transaction_date_cursor; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.transaction_date_cursor VALUES
	(true, '2026-12-11', 11, 1080, '2026-12-11', '2026-12-11', 11, 'server_today', NULL, '6c4e99c3-c66f-41e3-9b8d-9888be46b6d7');


--
-- Data for Name: user_avatars; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: user_notification_preferences; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: user_onboarding_marks; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: user_two_factor; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: users; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.users VALUES
	('6c4e99c3-c66f-41e3-9b8d-9888be46b6d7', 'sandbox_owner', '$argon2id$v=19$m=19456,t=2,p=1$57jigb5MotiMeRjYcWfS6A$ycY8DnnrowyxlSV3q9rG+KpARseIgnscnH/v6WUM0xo', 'owner', true, '2026-12-11 05:12:20.114743+00', '2026-12-11 05:12:20.114743+00', 1);


--
-- Data for Name: variant_lot_settings; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: variant_reorder_policies; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: variants; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.variants VALUES
	('43c38f7b-8fa8-44a7-a86d-4b3f72d3a5f3', '2d2e0f18-1565-41fd-93af-ca4e2d20e978', 'DEMO-001', '256 GB Black', 'serialized', 'new', 'imei', true, '2026-12-11 05:12:22.735701+00', '2026-12-11 05:12:22.772957+00', '0012345678001', 150.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('aa8d36aa-b4ab-4e3d-bcec-1568c6d0e384', 'c3a76069-850c-4f5e-8e05-67922db26502', 'DEMO-002', '128 GB Blue', 'serialized', 'new', 'imei', true, '2026-12-11 05:12:22.737367+00', '2026-12-11 05:12:22.785511+00', '0012345678002', 150.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('48da7831-61e4-4aa2-ba1a-c0eb54c969f3', 'a2236ace-19e2-415f-b6ff-cc819a8f4ce7', 'DEMO-003', '128 GB Grey', 'serialized', 'new', 'serial', true, '2026-12-11 05:12:22.737881+00', '2026-12-11 05:12:22.79366+00', '0012345678003', 150.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('fc8d4676-0844-4495-950c-841192a96083', '00b3387e-a041-43db-98e7-c5e6a68d55be', 'DEMO-004', '16 GB / 512 GB', 'serialized', 'new', 'serial', true, '2026-12-11 05:12:22.73834+00', '2026-12-11 05:12:22.801309+00', '0012345678004', 150.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('c4bd20d4-1938-4c5e-82c3-678af5f14cf5', 'f3a6fd86-be2e-4bb0-8ff7-bf405c25a071', 'DEMO-005', 'Black', 'serialized', 'new', 'serial', true, '2026-12-11 05:12:22.738773+00', '2026-12-11 05:12:22.808792+00', '0012345678005', 150.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('f1ffd02e-eb1c-4a7b-b342-0269df677c29', 'e4d35056-f015-44f1-8816-99f5405643ca', 'DEMO-006', 'White', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.739199+00', '2026-12-11 05:12:22.816494+00', '0012345678006', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('c4f132bd-2d68-4502-89bd-4f2d4c2e481d', 'd209c579-1285-4277-9bc2-454fa0752535', 'DEMO-007', '1 metre', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.741195+00', '2026-12-11 05:12:22.824194+00', '0012345678007', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('271f57d9-3c60-4ff0-80c2-1730c0a9ed9a', 'b100b1dd-df52-45c2-bc0c-26d098ac28b7', 'DEMO-008', '30 W', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.741606+00', '2026-12-11 05:12:22.832012+00', '0012345678008', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('7f32ea07-a711-439f-862b-225549c2ae81', 'b23aac99-b93d-4b6a-95c9-d8c198ec4b80', 'DEMO-009', '10000 mAh', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.742022+00', '2026-12-11 05:12:22.839349+00', '0012345678009', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('1d947a73-5926-46f7-846f-8ccbc011548e', '1f144381-150e-452e-a2a3-b3b9de68d90b', 'DEMO-010', 'Black', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.74245+00', '2026-12-11 05:12:22.847019+00', '0012345678010', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('7a44df11-de7d-497e-8a0e-f0e87e3918e0', '2104f974-cf00-4e9a-aa1a-dc0df3f4d58d', 'DEMO-011', 'Glass', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.742844+00', '2026-12-11 05:12:22.854588+00', '0012345678011', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('5ccc007f-b81a-4020-982b-cccb45236cd5', 'c8f9f040-6ca5-421d-bd5a-802621c7a6d9', 'DEMO-012', 'English', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.743243+00', '2026-12-11 05:12:22.861817+00', '0012345678012', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('20472d0a-00eb-4dbb-8e41-3923be847c80', '5646daa6-a003-43b2-b7e4-7b45a6719a6f', 'DEMO-013', 'Wireless', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.74373+00', '2026-12-11 05:12:22.869418+00', '0012345678013', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('c512f347-8633-4178-90b7-2fbb1ee697a5', '02f4eb7a-8fa3-4236-b984-fa5a23e85d48', 'DEMO-014', 'Portable', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.744159+00', '2026-12-11 05:12:22.876999+00', '0012345678014', 15.00, NULL, NULL, 0, NULL, NULL, 'counted'),
	('44d07f4a-9705-4dc7-a47f-b2411de5e56b', '7d3d79f7-4607-4707-b7d7-ec92af43bc22', 'DEMO-015', '4 ports', 'quantity', 'new', NULL, true, '2026-12-11 05:12:22.744602+00', '2026-12-11 05:12:22.884434+00', '0012345678015', 15.00, NULL, NULL, 0, NULL, NULL, 'counted');


--
-- Data for Name: warranty_claim_events; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: warranty_claims; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: warranty_policies; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Name: purchase_order_number_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.purchase_order_number_seq', 1, false);


--
-- Name: sales_work_number_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.sales_work_number_seq', 1, false);


--
-- Name: stock_cost_events_event_seq_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.stock_cost_events_event_seq_seq', 20, true);


--
-- Name: business_allowances business_allowances_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_allowances
    ADD CONSTRAINT business_allowances_pkey PRIMARY KEY (business_id, limit_key);


--
-- Name: business_plans business_plans_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_plans
    ADD CONSTRAINT business_plans_pkey PRIMARY KEY (business_id);


--
-- Name: businesses businesses_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.businesses
    ADD CONSTRAINT businesses_pkey PRIMARY KEY (business_id);


--
-- Name: businesses businesses_schema_name_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.businesses
    ADD CONSTRAINT businesses_schema_name_key UNIQUE (schema_name);


--
-- Name: console_announcement_dismissals console_announcement_dismissals_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_announcement_dismissals
    ADD CONSTRAINT console_announcement_dismissals_pkey PRIMARY KEY (announcement_id, identity_id);


--
-- Name: console_announcements console_announcements_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_announcements
    ADD CONSTRAINT console_announcements_pkey PRIMARY KEY (announcement_id);


--
-- Name: console_audit console_audit_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_audit
    ADD CONSTRAINT console_audit_pkey PRIMARY KEY (audit_id);


--
-- Name: console_daily_totals console_daily_totals_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_daily_totals
    ADD CONSTRAINT console_daily_totals_pkey PRIMARY KEY (day, metric);


--
-- Name: console_notices console_notices_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_notices
    ADD CONSTRAINT console_notices_pkey PRIMARY KEY (operator_id, kind, subject);


--
-- Name: console_operator_photos console_operator_photos_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_operator_photos
    ADD CONSTRAINT console_operator_photos_pkey PRIMARY KEY (operator_id);


--
-- Name: console_operator_two_factor console_operator_two_factor_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_operator_two_factor
    ADD CONSTRAINT console_operator_two_factor_pkey PRIMARY KEY (operator_id);


--
-- Name: console_operators console_operators_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_operators
    ADD CONSTRAINT console_operators_pkey PRIMARY KEY (operator_id);


--
-- Name: console_plans console_plans_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_plans
    ADD CONSTRAINT console_plans_pkey PRIMARY KEY (plan_id);


--
-- Name: console_sessions console_sessions_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_sessions
    ADD CONSTRAINT console_sessions_pkey PRIMARY KEY (session_id);


--
-- Name: console_settings console_settings_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_settings
    ADD CONSTRAINT console_settings_pkey PRIMARY KEY (singleton);


--
-- Name: console_setup_links console_setup_links_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_setup_links
    ADD CONSTRAINT console_setup_links_pkey PRIMARY KEY (link_id);


--
-- Name: console_shop_notes console_shop_notes_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_shop_notes
    ADD CONSTRAINT console_shop_notes_pkey PRIMARY KEY (note_id);


--
-- Name: control_schema_migrations control_schema_migrations_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.control_schema_migrations
    ADD CONSTRAINT control_schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: email_outbox email_outbox_dedupe_key_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.email_outbox
    ADD CONSTRAINT email_outbox_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: email_outbox email_outbox_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.email_outbox
    ADD CONSTRAINT email_outbox_pkey PRIMARY KEY (id);


--
-- Name: email_quota email_quota_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.email_quota
    ADD CONSTRAINT email_quota_pkey PRIMARY KEY (service);


--
-- Name: identities identities_email_normalized_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identities
    ADD CONSTRAINT identities_email_normalized_key UNIQUE (email_normalized);


--
-- Name: identities identities_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identities
    ADD CONSTRAINT identities_pkey PRIMARY KEY (identity_id);


--
-- Name: identity_links identity_links_identity_id_provider_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identity_links
    ADD CONSTRAINT identity_links_identity_id_provider_key UNIQUE (identity_id, provider);


--
-- Name: identity_links identity_links_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identity_links
    ADD CONSTRAINT identity_links_pkey PRIMARY KEY (provider, subject);


--
-- Name: identity_two_factor identity_two_factor_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identity_two_factor
    ADD CONSTRAINT identity_two_factor_pkey PRIMARY KEY (identity_id);


--
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (invitation_id);


--
-- Name: invitations invitations_token_hash_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.invitations
    ADD CONSTRAINT invitations_token_hash_key UNIQUE (token_hash);


--
-- Name: legacy_business legacy_business_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.legacy_business
    ADD CONSTRAINT legacy_business_pkey PRIMARY KEY (business_id);


--
-- Name: lifecycle_caps lifecycle_caps_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.lifecycle_caps
    ADD CONSTRAINT lifecycle_caps_pkey PRIMARY KEY (cap_id);


--
-- Name: lifecycle_caps lifecycle_caps_token_hash_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.lifecycle_caps
    ADD CONSTRAINT lifecycle_caps_token_hash_key UNIQUE (token_hash);


--
-- Name: login_throttle login_throttle_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.login_throttle
    ADD CONSTRAINT login_throttle_pkey PRIMARY KEY (throttle_key);


--
-- Name: membership_commands membership_commands_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.membership_commands
    ADD CONSTRAINT membership_commands_pkey PRIMARY KEY (business_id, identity_id, operation, request_key);


--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (business_id, identity_id);


--
-- Name: oidc_flows oidc_flows_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.oidc_flows
    ADD CONSTRAINT oidc_flows_pkey PRIMARY KEY (flow_id);


--
-- Name: oidc_flows oidc_flows_state_hash_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.oidc_flows
    ADD CONSTRAINT oidc_flows_state_hash_key UNIQUE (state_hash);


--
-- Name: product_lookup_answers product_lookup_answers_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.product_lookup_answers
    ADD CONSTRAINT product_lookup_answers_pkey PRIMARY KEY (code_kind, code, source);


--
-- Name: provisions provisions_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.provisions
    ADD CONSTRAINT provisions_pkey PRIMARY KEY (business_id);


--
-- Name: request_cooldowns request_cooldowns_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.request_cooldowns
    ADD CONSTRAINT request_cooldowns_pkey PRIMARY KEY (cooldown_key);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (session_id);


--
-- Name: sessions sessions_token_hash_key; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.sessions
    ADD CONSTRAINT sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: shop_exports shop_exports_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.shop_exports
    ADD CONSTRAINT shop_exports_pkey PRIMARY KEY (export_id);


--
-- Name: signup_intents signup_intents_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.signup_intents
    ADD CONSTRAINT signup_intents_pkey PRIMARY KEY (intent_id);


--
-- Name: support_requests support_requests_pkey; Type: CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.support_requests
    ADD CONSTRAINT support_requests_pkey PRIMARY KEY (request_id);


--
-- Name: _sqlx_migrations _sqlx_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public._sqlx_migrations
    ADD CONSTRAINT _sqlx_migrations_pkey PRIMARY KEY (version);


--
-- Name: accounting_periods accounting_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_pkey PRIMARY KEY (id);


--
-- Name: accounts accounts_account_purpose_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_account_purpose_key UNIQUE (account_purpose);


--
-- Name: accounts accounts_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_code_key UNIQUE (code);


--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);


--
-- Name: allocations allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_pkey PRIMARY KEY (id);


--
-- Name: audit_events audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);


--
-- Name: brands brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);


--
-- Name: built_in_property_labels built_in_property_labels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.built_in_property_labels
    ADD CONSTRAINT built_in_property_labels_pkey PRIMARY KEY (record_kind, field);


--
-- Name: business_logo_assets business_logo_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_logo_assets
    ADD CONSTRAINT business_logo_assets_pkey PRIMARY KEY (id);


--
-- Name: business_logo_assets business_logo_assets_sha256_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_logo_assets
    ADD CONSTRAINT business_logo_assets_sha256_key UNIQUE (sha256);


--
-- Name: calendar_events calendar_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_events
    ADD CONSTRAINT calendar_events_pkey PRIMARY KEY (id);


--
-- Name: card_settlement_sources card_settlement_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlement_sources
    ADD CONSTRAINT card_settlement_sources_pkey PRIMARY KEY (id);


--
-- Name: card_settlements card_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlements
    ADD CONSTRAINT card_settlements_pkey PRIMARY KEY (id);


--
-- Name: cash_session_movements cash_session_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_movements
    ADD CONSTRAINT cash_session_movements_pkey PRIMARY KEY (id);


--
-- Name: cash_session_z_reports cash_session_z_reports_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_z_reports
    ADD CONSTRAINT cash_session_z_reports_number_unique UNIQUE (z_number);


--
-- Name: cash_session_z_reports cash_session_z_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_z_reports
    ADD CONSTRAINT cash_session_z_reports_pkey PRIMARY KEY (session_id);


--
-- Name: cash_sessions cash_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_pkey PRIMARY KEY (id);


--
-- Name: catalog_base_units catalog_base_units_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_base_units
    ADD CONSTRAINT catalog_base_units_pkey PRIMARY KEY (id);


--
-- Name: catalog_categories catalog_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_categories
    ADD CONSTRAINT catalog_categories_pkey PRIMARY KEY (id);


--
-- Name: catalog_import_commits catalog_import_commits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_import_commits
    ADD CONSTRAINT catalog_import_commits_pkey PRIMARY KEY (actor_user_id, idempotency_key);


--
-- Name: catalog_pack_versions catalog_pack_versions_pack_key_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_pack_versions
    ADD CONSTRAINT catalog_pack_versions_pack_key_version_key UNIQUE (pack_key, version);


--
-- Name: catalog_pack_versions catalog_pack_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_pack_versions
    ADD CONSTRAINT catalog_pack_versions_pkey PRIMARY KEY (id);


--
-- Name: catalog_unit_mutations catalog_unit_mutations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_unit_mutations
    ADD CONSTRAINT catalog_unit_mutations_pkey PRIMARY KEY (actor_user_id, idempotency_key);


--
-- Name: credit_limit_overrides credit_limit_overrides_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_limit_overrides
    ADD CONSTRAINT credit_limit_overrides_document_id_key UNIQUE (document_id);


--
-- Name: credit_limit_overrides credit_limit_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_limit_overrides
    ADD CONSTRAINT credit_limit_overrides_pkey PRIMARY KEY (id);


--
-- Name: custom_properties custom_properties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_properties
    ADD CONSTRAINT custom_properties_pkey PRIMARY KEY (id);


--
-- Name: custom_property_access custom_property_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_access
    ADD CONSTRAINT custom_property_access_pkey PRIMARY KEY (property_id, role);


--
-- Name: custom_property_links custom_property_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_links
    ADD CONSTRAINT custom_property_links_pkey PRIMARY KEY (property_id, record_id, target_id);


--
-- Name: custom_property_values custom_property_values_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_values
    ADD CONSTRAINT custom_property_values_pkey PRIMARY KEY (property_id, record_id);


--
-- Name: customer_groups customer_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_groups
    ADD CONSTRAINT customer_groups_pkey PRIMARY KEY (id);


--
-- Name: database_view_sets database_view_sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_view_sets
    ADD CONSTRAINT database_view_sets_pkey PRIMARY KEY (id);


--
-- Name: device_identifier_corrections device_identifier_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifier_corrections
    ADD CONSTRAINT device_identifier_corrections_pkey PRIMARY KEY (id);


--
-- Name: device_identifiers device_identifiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifiers
    ADD CONSTRAINT device_identifiers_pkey PRIMARY KEY (id);


--
-- Name: device_warranties device_warranties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_warranties
    ADD CONSTRAINT device_warranties_pkey PRIMARY KEY (id);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: dining_tables dining_tables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dining_tables
    ADD CONSTRAINT dining_tables_pkey PRIMARY KEY (id);


--
-- Name: document_artifact_requests document_artifact_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifact_requests
    ADD CONSTRAINT document_artifact_requests_pkey PRIMARY KEY (business_id, actor_id, idempotency_key);


--
-- Name: document_artifacts document_artifacts_business_id_document_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifacts
    ADD CONSTRAINT document_artifacts_business_id_document_id_id_key UNIQUE (business_id, document_id, id);


--
-- Name: document_artifacts document_artifacts_business_id_document_id_snapshot_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifacts
    ADD CONSTRAINT document_artifacts_business_id_document_id_snapshot_version_key UNIQUE (business_id, document_id, snapshot_version, snapshot_checksum, template, template_version, paper);


--
-- Name: document_artifacts document_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifacts
    ADD CONSTRAINT document_artifacts_pkey PRIMARY KEY (id);


--
-- Name: document_artifacts document_artifacts_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifacts
    ADD CONSTRAINT document_artifacts_storage_key_key UNIQUE (storage_key);


--
-- Name: document_corrections document_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_corrections
    ADD CONSTRAINT document_corrections_pkey PRIMARY KEY (id);


--
-- Name: document_corrections document_corrections_revision_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_corrections
    ADD CONSTRAINT document_corrections_revision_unique UNIQUE (document_id, revision);


--
-- Name: document_deliveries document_deliveries_business_id_actor_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_deliveries
    ADD CONSTRAINT document_deliveries_business_id_actor_id_idempotency_key_key UNIQUE (business_id, actor_id, idempotency_key);


--
-- Name: document_deliveries document_deliveries_business_id_document_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_deliveries
    ADD CONSTRAINT document_deliveries_business_id_document_id_id_key UNIQUE (business_id, document_id, id);


--
-- Name: document_deliveries document_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_deliveries
    ADD CONSTRAINT document_deliveries_pkey PRIMARY KEY (id);


--
-- Name: document_delivery_attempts document_delivery_attempts_delivery_id_ordinal_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_attempts
    ADD CONSTRAINT document_delivery_attempts_delivery_id_ordinal_key UNIQUE (delivery_id, ordinal);


--
-- Name: document_delivery_attempts document_delivery_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_attempts
    ADD CONSTRAINT document_delivery_attempts_pkey PRIMARY KEY (id);


--
-- Name: document_delivery_confirmations document_delivery_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_confirmations
    ADD CONSTRAINT document_delivery_confirmations_pkey PRIMARY KEY (business_id, event_id);


--
-- Name: document_delivery_deadletters document_delivery_deadletters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_deadletters
    ADD CONSTRAINT document_delivery_deadletters_pkey PRIMARY KEY (delivery_id);


--
-- Name: document_delivery_events document_delivery_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_events
    ADD CONSTRAINT document_delivery_events_pkey PRIMARY KEY (id);


--
-- Name: document_delivery_retry_requests document_delivery_retry_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_retry_requests
    ADD CONSTRAINT document_delivery_retry_requests_pkey PRIMARY KEY (business_id, actor_id, idempotency_key);


--
-- Name: document_event_outbox document_event_outbox_document_id_snapshot_version_event_ty_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_event_outbox
    ADD CONSTRAINT document_event_outbox_document_id_snapshot_version_event_ty_key UNIQUE (document_id, snapshot_version, event_type);


--
-- Name: document_event_outbox document_event_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_event_outbox
    ADD CONSTRAINT document_event_outbox_pkey PRIMARY KEY (id);


--
-- Name: document_issue_presentations document_issue_presentations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_presentations
    ADD CONSTRAINT document_issue_presentations_pkey PRIMARY KEY (document_id);


--
-- Name: document_issue_sale_channels document_issue_sale_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_sale_channels
    ADD CONSTRAINT document_issue_sale_channels_pkey PRIMARY KEY (document_id);


--
-- Name: document_issue_service_facts document_issue_service_facts_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_service_facts
    ADD CONSTRAINT document_issue_service_facts_number_unique UNIQUE (business_date, order_number);


--
-- Name: document_issue_service_facts document_issue_service_facts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_service_facts
    ADD CONSTRAINT document_issue_service_facts_pkey PRIMARY KEY (document_id);


--
-- Name: document_issue_snapshots document_issue_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_snapshots
    ADD CONSTRAINT document_issue_snapshots_pkey PRIMARY KEY (document_id);


--
-- Name: document_lines document_lines_document_id_line_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_document_id_line_no_key UNIQUE (document_id, line_no);


--
-- Name: document_lines document_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_pkey PRIMARY KEY (id);


--
-- Name: document_lot_allocations document_lot_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lot_allocations
    ADD CONSTRAINT document_lot_allocations_pkey PRIMARY KEY (id);


--
-- Name: document_number_series document_number_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_number_series
    ADD CONSTRAINT document_number_series_pkey PRIMARY KEY (doc_type);


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_payment_terms_overrides
    ADD CONSTRAINT document_payment_terms_overrides_pkey PRIMARY KEY (document_id);


--
-- Name: document_render_revisions document_render_revisions_correction_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_revisions
    ADD CONSTRAINT document_render_revisions_correction_id_key UNIQUE (correction_id);


--
-- Name: document_render_revisions document_render_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_revisions
    ADD CONSTRAINT document_render_revisions_pkey PRIMARY KEY (document_id, revision);


--
-- Name: document_render_snapshots document_render_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_snapshots
    ADD CONSTRAINT document_render_snapshots_pkey PRIMARY KEY (document_id);


--
-- Name: documents documents_doc_type_doc_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_doc_type_doc_number_key UNIQUE (doc_type, doc_number);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: expense_categories expense_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_pkey PRIMARY KEY (id);


--
-- Name: expense_document_categories expense_document_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_document_categories
    ADD CONSTRAINT expense_document_categories_pkey PRIMARY KEY (document_id);


--
-- Name: fulfillment_events fulfillment_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_events
    ADD CONSTRAINT fulfillment_events_pkey PRIMARY KEY (id);


--
-- Name: fulfillment_record_lines fulfillment_record_lines_fulfillment_id_document_line_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_record_lines
    ADD CONSTRAINT fulfillment_record_lines_fulfillment_id_document_line_id_key UNIQUE (fulfillment_id, document_line_id);


--
-- Name: fulfillment_record_lines fulfillment_record_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_record_lines
    ADD CONSTRAINT fulfillment_record_lines_pkey PRIMARY KEY (id);


--
-- Name: fulfillment_records fulfillment_records_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_records
    ADD CONSTRAINT fulfillment_records_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: fulfillment_records fulfillment_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_records
    ADD CONSTRAINT fulfillment_records_pkey PRIMARY KEY (id);


--
-- Name: fulfillment_transition_idempotency fulfillment_transition_idempotency_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_transition_idempotency
    ADD CONSTRAINT fulfillment_transition_idempotency_pkey PRIMARY KEY (actor_user_id, idempotency_key);


--
-- Name: idempotency_keys idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (actor_user_id, request_key);


--
-- Name: inventory_adjustment_lines inventory_adjustment_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustment_lines
    ADD CONSTRAINT inventory_adjustment_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_adjustments inventory_adjustments_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: inventory_adjustments inventory_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_pkey PRIMARY KEY (id);


--
-- Name: inventory_locations inventory_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_pkey PRIMARY KEY (id);


--
-- Name: inventory_lot_attributions inventory_lot_attributions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_attributions
    ADD CONSTRAINT inventory_lot_attributions_pkey PRIMARY KEY (id);


--
-- Name: inventory_lot_events inventory_lot_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_pkey PRIMARY KEY (id);


--
-- Name: inventory_lots inventory_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_pkey PRIMARY KEY (id);


--
-- Name: inventory_transfer_actions inventory_transfer_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_actions
    ADD CONSTRAINT inventory_transfer_actions_pkey PRIMARY KEY (actor_user_id, request_key);


--
-- Name: inventory_transfer_lines inventory_transfer_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_transfers inventory_transfers_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: inventory_transfers inventory_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_pkey PRIMARY KEY (id);


--
-- Name: invoice_drafts invoice_drafts_consumed_document_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_consumed_document_unique UNIQUE (consumed_document_id);


--
-- Name: invoice_drafts invoice_drafts_creator_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_creator_key_unique UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: invoice_drafts invoice_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_pkey PRIMARY KEY (id);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_creator_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_creator_key_unique UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_delivery_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_delivery_id_key UNIQUE (delivery_id);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_pkey PRIMARY KEY (id);


--
-- Name: invoice_share_links invoice_share_links_creator_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_creator_key_unique UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: invoice_share_links invoice_share_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_pkey PRIMARY KEY (id);


--
-- Name: invoice_share_links invoice_share_links_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_token_hash_key UNIQUE (token_hash);


--
-- Name: journal_lines journal_lines_journal_id_line_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_journal_id_line_no_key UNIQUE (journal_id, line_no);


--
-- Name: journal_lines journal_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_pkey PRIMARY KEY (id);


--
-- Name: journals journals_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_document_id_key UNIQUE (document_id);


--
-- Name: journals journals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_pkey PRIMARY KEY (id);


--
-- Name: kitchen_ticket_lines kitchen_ticket_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_ticket_lines
    ADD CONSTRAINT kitchen_ticket_lines_pkey PRIMARY KEY (ticket_id, "position");


--
-- Name: kitchen_tickets kitchen_tickets_document_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_document_unique UNIQUE (document_id, station);


--
-- Name: kitchen_tickets kitchen_tickets_held_send_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_held_send_unique UNIQUE (held_cart_id, held_cart_version, station);


--
-- Name: kitchen_tickets kitchen_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_pkey PRIMARY KEY (id);


--
-- Name: label_printer_rolls label_printer_rolls_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.label_printer_rolls
    ADD CONSTRAINT label_printer_rolls_pkey PRIMARY KEY (printer_id, width_mm, height_mm, gap_mm, across);


--
-- Name: label_printers label_printers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.label_printers
    ADD CONSTRAINT label_printers_pkey PRIMARY KEY (id);


--
-- Name: login_throttle login_throttle_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_throttle
    ADD CONSTRAINT login_throttle_pkey PRIMARY KEY (throttle_key);


--
-- Name: option_choices option_choices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_choices
    ADD CONSTRAINT option_choices_pkey PRIMARY KEY (id);


--
-- Name: option_groups option_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_groups
    ADD CONSTRAINT option_groups_pkey PRIMARY KEY (id);


--
-- Name: parties parties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_pkey PRIMARY KEY (id);


--
-- Name: party_avatars party_avatars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_avatars
    ADD CONSTRAINT party_avatars_pkey PRIMARY KEY (party_id);


--
-- Name: party_import_commits party_import_commits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_import_commits
    ADD CONSTRAINT party_import_commits_pkey PRIMARY KEY (actor_user_id, idempotency_key);


--
-- Name: party_notes party_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_pkey PRIMARY KEY (id);


--
-- Name: pos_held_carts pos_held_carts_consumed_document_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_consumed_document_unique UNIQUE (consumed_document_id);


--
-- Name: pos_held_carts pos_held_carts_creator_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_creator_key_unique UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: pos_held_carts pos_held_carts_order_number_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_order_number_unique UNIQUE (order_business_date, order_number);


--
-- Name: pos_held_carts pos_held_carts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_pkey PRIMARY KEY (id);


--
-- Name: pos_quick_keys pos_quick_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_quick_keys
    ADD CONSTRAINT pos_quick_keys_pkey PRIMARY KEY (id);


--
-- Name: price_group_prices price_group_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_group_prices
    ADD CONSTRAINT price_group_prices_pkey PRIMARY KEY (id);


--
-- Name: price_groups price_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_groups
    ADD CONSTRAINT price_groups_pkey PRIMARY KEY (id);


--
-- Name: product_images product_images_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_pkey PRIMARY KEY (id);


--
-- Name: product_option_groups product_option_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_pkey PRIMARY KEY (product_id, group_id);


--
-- Name: product_trims product_trims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_trims
    ADD CONSTRAINT product_trims_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: promotion_category_eligibilities promotion_category_eligibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_category_eligibilities
    ADD CONSTRAINT promotion_category_eligibilities_pkey PRIMARY KEY (promotion_id, category_id);


--
-- Name: promotion_customer_group_eligibilities promotion_customer_group_eligibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_customer_group_eligibilities
    ADD CONSTRAINT promotion_customer_group_eligibilities_pkey PRIMARY KEY (promotion_id, customer_group_id);


--
-- Name: promotion_item_eligibilities promotion_item_eligibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_item_eligibilities
    ADD CONSTRAINT promotion_item_eligibilities_pkey PRIMARY KEY (promotion_id, item_kind, item_id);


--
-- Name: promotions promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT promotions_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_lines purchase_order_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_lines purchase_order_lines_purchase_order_id_line_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_purchase_order_id_line_no_key UNIQUE (purchase_order_id, line_no);


--
-- Name: purchase_order_lines purchase_order_lines_purchase_order_id_variant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_purchase_order_id_variant_id_key UNIQUE (purchase_order_id, variant_id);


--
-- Name: purchase_order_receipt_lines purchase_order_receipt_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipt_lines
    ADD CONSTRAINT purchase_order_receipt_lines_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_receipt_lines purchase_order_receipt_lines_receipt_id_purchase_order_line_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipt_lines
    ADD CONSTRAINT purchase_order_receipt_lines_receipt_id_purchase_order_line_key UNIQUE (receipt_id, purchase_order_line_id);


--
-- Name: purchase_order_receipts purchase_order_receipts_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: purchase_order_receipts purchase_order_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_receipts purchase_order_receipts_purchase_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_purchase_document_id_key UNIQUE (purchase_document_id);


--
-- Name: purchase_orders purchase_orders_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: purchase_orders purchase_orders_order_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_order_number_key UNIQUE (order_number);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: quote_approval_receipts quote_approval_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_pkey PRIMARY KEY (id);


--
-- Name: quote_approval_receipts quote_approval_receipts_revision_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_revision_id_key UNIQUE (revision_id);


--
-- Name: quote_approval_receipts quote_approval_receipts_work_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_work_item_id_key UNIQUE (work_item_id);


--
-- Name: quote_decline_receipts quote_decline_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_decline_receipts
    ADD CONSTRAINT quote_decline_receipts_pkey PRIMARY KEY (id);


--
-- Name: quote_decline_receipts quote_decline_receipts_revision_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_decline_receipts
    ADD CONSTRAINT quote_decline_receipts_revision_unique UNIQUE (revision_id);


--
-- Name: quote_mutation_requests quote_mutation_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_mutation_requests
    ADD CONSTRAINT quote_mutation_requests_pkey PRIMARY KEY (actor_kind, actor_key, operation, request_key);


--
-- Name: quote_resource_grants quote_resource_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_resource_grants
    ADD CONSTRAINT quote_resource_grants_pkey PRIMARY KEY (id);


--
-- Name: quote_resource_grants quote_resource_grants_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_resource_grants
    ADD CONSTRAINT quote_resource_grants_token_hash_key UNIQUE (token_hash);


--
-- Name: quote_revisions quote_revisions_id_business_id_work_item_id_snapshot_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_revisions
    ADD CONSTRAINT quote_revisions_id_business_id_work_item_id_snapshot_hash_key UNIQUE (id, business_id, work_item_id, snapshot_hash);


--
-- Name: quote_revisions quote_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_revisions
    ADD CONSTRAINT quote_revisions_pkey PRIMARY KEY (id);


--
-- Name: quote_revisions quote_revisions_work_item_id_revision_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_revisions
    ADD CONSTRAINT quote_revisions_work_item_id_revision_number_key UNIQUE (work_item_id, revision_number);


--
-- Name: recipe_lines recipe_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_lines
    ADD CONSTRAINT recipe_lines_pkey PRIMARY KEY (id);


--
-- Name: recipe_lines recipe_lines_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_lines
    ADD CONSTRAINT recipe_lines_unique UNIQUE (variant_id, ingredient_variant_id);


--
-- Name: record_stamps record_stamps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_stamps
    ADD CONSTRAINT record_stamps_pkey PRIMARY KEY (entity_type, entity_id);


--
-- Name: recorded_settlements recorded_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recorded_settlements
    ADD CONSTRAINT recorded_settlements_pkey PRIMARY KEY (id);


--
-- Name: sale_credit_note_commands sale_credit_note_commands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_note_commands
    ADD CONSTRAINT sale_credit_note_commands_pkey PRIMARY KEY (actor_user_id, operation, idempotency_key);


--
-- Name: sale_credit_note_lines sale_credit_note_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_note_lines
    ADD CONSTRAINT sale_credit_note_lines_pkey PRIMARY KEY (credit_note_id, original_line_no);


--
-- Name: sale_credit_notes sale_credit_notes_issued_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_issued_document_id_key UNIQUE (issued_document_id);


--
-- Name: sale_credit_notes sale_credit_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_pkey PRIMARY KEY (id);


--
-- Name: sales_channels sales_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_channels
    ADD CONSTRAINT sales_channels_pkey PRIMARY KEY (id);


--
-- Name: sales_order_reservations sales_order_reservations_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: sales_order_reservations sales_order_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_pkey PRIMARY KEY (id);


--
-- Name: sales_work_fulfillment_lines sales_work_fulfillment_lines_fulfillment_id_work_line_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillment_lines
    ADD CONSTRAINT sales_work_fulfillment_lines_fulfillment_id_work_line_id_key UNIQUE (fulfillment_id, work_line_id);


--
-- Name: sales_work_fulfillment_lines sales_work_fulfillment_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillment_lines
    ADD CONSTRAINT sales_work_fulfillment_lines_pkey PRIMARY KEY (id);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_pkey PRIMARY KEY (id);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_sale_document_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_sale_document_id_key UNIQUE (sale_document_id);


--
-- Name: sales_work_items sales_work_items_created_by_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_created_by_user_id_idempotency_key_key UNIQUE (created_by_user_id, idempotency_key);


--
-- Name: sales_work_items sales_work_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_pkey PRIMARY KEY (id);


--
-- Name: sales_work_items sales_work_items_work_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_work_number_key UNIQUE (work_number);


--
-- Name: sales_work_lines sales_work_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_pkey PRIMARY KEY (id);


--
-- Name: sales_work_lines sales_work_lines_work_item_id_line_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_work_item_id_line_no_key UNIQUE (work_item_id, line_no);


--
-- Name: service_order_counters service_order_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_order_counters
    ADD CONSTRAINT service_order_counters_pkey PRIMARY KEY (business_date);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: shop_settings shop_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_settings
    ADD CONSTRAINT shop_settings_pkey PRIMARY KEY (id);


--
-- Name: staff_permission_overrides staff_permission_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_permission_overrides
    ADD CONSTRAINT staff_permission_overrides_pkey PRIMARY KEY (user_id, permission);


--
-- Name: stock_cost_events stock_cost_events_event_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_event_seq_key UNIQUE (event_seq);


--
-- Name: stock_cost_events stock_cost_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_pkey PRIMARY KEY (id);


--
-- Name: stocktake_count_lines stocktake_count_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_count_lines
    ADD CONSTRAINT stocktake_count_lines_pkey PRIMARY KEY (id);


--
-- Name: stocktake_expected_lines stocktake_expected_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_expected_lines
    ADD CONSTRAINT stocktake_expected_lines_pkey PRIMARY KEY (id);


--
-- Name: stocktake_sessions stocktake_sessions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: stocktake_sessions stocktake_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_pkey PRIMARY KEY (id);


--
-- Name: stocktake_surplus_costs stocktake_surplus_costs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_surplus_costs
    ADD CONSTRAINT stocktake_surplus_costs_pkey PRIMARY KEY (session_id, variant_id);


--
-- Name: subledger_entries subledger_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subledger_entries
    ADD CONSTRAINT subledger_entries_pkey PRIMARY KEY (id);


--
-- Name: transaction_date_cursor transaction_date_cursor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_date_cursor
    ADD CONSTRAINT transaction_date_cursor_pkey PRIMARY KEY (singleton);


--
-- Name: user_avatars user_avatars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_avatars
    ADD CONSTRAINT user_avatars_pkey PRIMARY KEY (user_id);


--
-- Name: user_notification_preferences user_notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notification_preferences
    ADD CONSTRAINT user_notification_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: user_onboarding_marks user_onboarding_marks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_onboarding_marks
    ADD CONSTRAINT user_onboarding_marks_pkey PRIMARY KEY (user_id, mark);


--
-- Name: user_two_factor user_two_factor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_two_factor
    ADD CONSTRAINT user_two_factor_pkey PRIMARY KEY (user_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: variant_lot_settings variant_lot_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_lot_settings
    ADD CONSTRAINT variant_lot_settings_pkey PRIMARY KEY (variant_id);


--
-- Name: variant_reorder_policies variant_reorder_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_reorder_policies
    ADD CONSTRAINT variant_reorder_policies_pkey PRIMARY KEY (variant_id);


--
-- Name: variants variants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variants
    ADD CONSTRAINT variants_pkey PRIMARY KEY (id);


--
-- Name: variants variants_sku_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variants
    ADD CONSTRAINT variants_sku_key UNIQUE (sku);


--
-- Name: warranty_claim_events warranty_claim_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claim_events
    ADD CONSTRAINT warranty_claim_events_pkey PRIMARY KEY (id);


--
-- Name: warranty_claims warranty_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claims
    ADD CONSTRAINT warranty_claims_pkey PRIMARY KEY (id);


--
-- Name: warranty_policies warranty_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_policies
    ADD CONSTRAINT warranty_policies_pkey PRIMARY KEY (id);


--
-- Name: business_plans_plan_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX business_plans_plan_idx ON kawave_control.business_plans USING btree (plan_id);


--
-- Name: businesses_access_link_hash_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX businesses_access_link_hash_key ON kawave_control.businesses USING btree (access_link_hash) WHERE (access_link_hash IS NOT NULL);


--
-- Name: businesses_access_pending_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX businesses_access_pending_idx ON kawave_control.businesses USING btree (access_requested_at) WHERE (access_status = 'pending'::text);


--
-- Name: console_announcements_live_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_announcements_live_idx ON kawave_control.console_announcements USING btree (starts_at) WHERE (ended_at IS NULL);


--
-- Name: console_audit_actor_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_audit_actor_idx ON kawave_control.console_audit USING btree (actor_id, occurred_at DESC);


--
-- Name: console_audit_business_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_audit_business_idx ON kawave_control.console_audit USING btree (business_id, occurred_at DESC) WHERE (business_id IS NOT NULL);


--
-- Name: console_audit_idempotency_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_audit_idempotency_key ON kawave_control.console_audit USING btree (actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: console_audit_target_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_audit_target_idx ON kawave_control.console_audit USING btree (target_id, occurred_at DESC) WHERE (target_id IS NOT NULL);


--
-- Name: console_audit_time_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_audit_time_idx ON kawave_control.console_audit USING btree (occurred_at DESC, audit_id DESC);


--
-- Name: console_notices_sent_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_notices_sent_idx ON kawave_control.console_notices USING btree (sent_at);


--
-- Name: console_operators_email_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_operators_email_key ON kawave_control.console_operators USING btree (email_normalized);


--
-- Name: console_operators_setup_mail_due_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_operators_setup_mail_due_idx ON kawave_control.console_operators USING btree (setup_mail_due_at) WHERE (setup_mail_due_at IS NOT NULL);


--
-- Name: console_plans_name_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_plans_name_key ON kawave_control.console_plans USING btree (lower(name));


--
-- Name: console_plans_one_default; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_plans_one_default ON kawave_control.console_plans USING btree (is_default) WHERE is_default;


--
-- Name: console_sessions_operator_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_sessions_operator_idx ON kawave_control.console_sessions USING btree (operator_id, created_at DESC);


--
-- Name: console_sessions_token_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_sessions_token_key ON kawave_control.console_sessions USING btree (token_hash);


--
-- Name: console_setup_links_open_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_setup_links_open_idx ON kawave_control.console_setup_links USING btree (operator_id, purpose) WHERE ((used_at IS NULL) AND (replaced_at IS NULL));


--
-- Name: console_setup_links_token_key; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX console_setup_links_token_key ON kawave_control.console_setup_links USING btree (token_hash);


--
-- Name: console_shop_notes_business_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX console_shop_notes_business_idx ON kawave_control.console_shop_notes USING btree (business_id, pinned DESC, created_at DESC);


--
-- Name: email_outbox_business_recent_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX email_outbox_business_recent_idx ON kawave_control.email_outbox USING btree (business_id, created_at) WHERE (business_id IS NOT NULL);


--
-- Name: email_outbox_due_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX email_outbox_due_idx ON kawave_control.email_outbox USING btree (status, not_before);


--
-- Name: email_outbox_expiry_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX email_outbox_expiry_idx ON kawave_control.email_outbox USING btree (expires_at);


--
-- Name: email_send_events_service_time_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX email_send_events_service_time_idx ON kawave_control.email_send_events USING btree (service, sent_at);


--
-- Name: invitations_pending_recipient; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX invitations_pending_recipient ON kawave_control.invitations USING btree (business_id, recipient_identity_id) WHERE (status = 'pending'::text);


--
-- Name: lifecycle_caps_expires_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX lifecycle_caps_expires_idx ON kawave_control.lifecycle_caps USING btree (expires_at) WHERE ((consumed_at IS NULL) AND (revoked_at IS NULL));


--
-- Name: lifecycle_caps_identity_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX lifecycle_caps_identity_idx ON kawave_control.lifecycle_caps USING btree (identity_id);


--
-- Name: memberships_identity_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX memberships_identity_idx ON kawave_control.memberships USING btree (identity_id);


--
-- Name: oidc_flows_expires_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX oidc_flows_expires_idx ON kawave_control.oidc_flows USING btree (expires_at);


--
-- Name: oidc_flows_session_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX oidc_flows_session_idx ON kawave_control.oidc_flows USING btree (identity_id, session_id) WHERE (used_at IS NULL);


--
-- Name: product_lookup_answers_expiry_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX product_lookup_answers_expiry_idx ON kawave_control.product_lookup_answers USING btree (expires_at);


--
-- Name: sessions_business_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX sessions_business_idx ON kawave_control.sessions USING btree (business_id);


--
-- Name: sessions_expires_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX sessions_expires_idx ON kawave_control.sessions USING btree (expires_at);


--
-- Name: sessions_identity_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX sessions_identity_idx ON kawave_control.sessions USING btree (identity_id);


--
-- Name: shop_exports_shop_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX shop_exports_shop_idx ON kawave_control.shop_exports USING btree (business_id, created_at DESC);


--
-- Name: signup_intents_email_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX signup_intents_email_idx ON kawave_control.signup_intents USING btree (email_normalized);


--
-- Name: signup_intents_one_pending_per_email; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE UNIQUE INDEX signup_intents_one_pending_per_email ON kawave_control.signup_intents USING btree (email_normalized) WHERE (status = 'pending'::text);


--
-- Name: support_requests_inbox_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX support_requests_inbox_idx ON kawave_control.support_requests USING btree (created_at DESC, request_id) WHERE (done_at IS NULL);


--
-- Name: support_requests_sender_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX support_requests_sender_idx ON kawave_control.support_requests USING btree (identity_id, created_at DESC);


--
-- Name: support_requests_shop_idx; Type: INDEX; Schema: kawave_control; Owner: -
--

CREATE INDEX support_requests_shop_idx ON kawave_control.support_requests USING btree (business_id, created_at DESC);


--
-- Name: accounting_periods_range_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX accounting_periods_range_idx ON public.accounting_periods USING btree (starts_on, ends_on);


--
-- Name: allocations_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_document_idx ON public.allocations USING btree (document_id);


--
-- Name: allocations_source_entry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_source_entry_idx ON public.allocations USING btree (source_entry_id);


--
-- Name: allocations_target_entry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX allocations_target_entry_idx ON public.allocations USING btree (target_entry_id);


--
-- Name: audit_events_calendar_activity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_calendar_activity_idx ON public.audit_events USING btree (action, occurred_at) WHERE (action = ANY (ARRAY['device.release_hold'::text, 'inventory_transfer.cancel'::text, 'inventory_transfer.create'::text, 'inventory_transfer.dispatch'::text, 'inventory_transfer.receive'::text, 'inventory_transfer.return'::text, 'period.close'::text, 'period.reopen'::text, 'product.update'::text, 'quote.approve'::text, 'quote.decline'::text, 'quote.revision.issue'::text, 'sales_work.accept'::text, 'sales_work.cancel'::text, 'sales_work.issue'::text, 'service.update'::text, 'variant.update'::text]));


--
-- Name: audit_events_custom_value_record_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_custom_value_record_idx ON public.audit_events USING btree (((payload ->> 'record_id'::text))) WHERE ((entity_type = 'custom_property'::text) AND (action = 'custom_property.set_value'::text));


--
-- Name: audit_events_entity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_entity_idx ON public.audit_events USING btree (entity_type, entity_id);


--
-- Name: audit_events_occurred_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_events_occurred_at_idx ON public.audit_events USING btree (occurred_at DESC);


--
-- Name: brands_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brands_name_unique ON public.brands USING btree (lower(name));


--
-- Name: calendar_events_author_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX calendar_events_author_idempotency_key ON public.calendar_events USING btree (created_by_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: calendar_events_live_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_events_live_range ON public.calendar_events USING btree (range_start, range_end) WHERE (removed_at IS NULL);


--
-- Name: calendar_events_live_recurring; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_events_live_recurring ON public.calendar_events USING btree (range_start, recurrence_until) WHERE ((removed_at IS NULL) AND (rrule IS NOT NULL));


--
-- Name: card_settlement_sources_recorded_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX card_settlement_sources_recorded_idx ON public.card_settlement_sources USING btree (recorded_settlement_id);


--
-- Name: card_settlement_sources_settlement_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX card_settlement_sources_settlement_idx ON public.card_settlement_sources USING btree (card_settlement_id);


--
-- Name: card_settlements_terminal_reference_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX card_settlements_terminal_reference_uidx ON public.card_settlements USING btree (terminal_reference) WHERE ((terminal_reference IS NOT NULL) AND (btrim(terminal_reference) <> ''::text));


--
-- Name: cash_session_movements_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_session_movements_document_idx ON public.cash_session_movements USING btree (document_id);


--
-- Name: cash_session_movements_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_session_movements_session_idx ON public.cash_session_movements USING btree (session_id);


--
-- Name: cash_sessions_one_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cash_sessions_one_open ON public.cash_sessions USING btree ((true)) WHERE (status = 'open'::text);


--
-- Name: cash_sessions_status_opened_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cash_sessions_status_opened_idx ON public.cash_sessions USING btree (status, opened_at DESC);


--
-- Name: catalog_base_units_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX catalog_base_units_name_unique ON public.catalog_base_units USING btree (lower(name));


--
-- Name: catalog_base_units_symbol_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX catalog_base_units_symbol_unique ON public.catalog_base_units USING btree (lower(symbol));


--
-- Name: catalog_categories_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX catalog_categories_name_unique ON public.catalog_categories USING btree (lower(name));


--
-- Name: catalog_pack_versions_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX catalog_pack_versions_one_active ON public.catalog_pack_versions USING btree (pack_key) WHERE is_active;


--
-- Name: catalog_pack_versions_variant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX catalog_pack_versions_variant_idx ON public.catalog_pack_versions USING btree (variant_id, pack_key, version DESC);


--
-- Name: custom_properties_author_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX custom_properties_author_idempotency_key ON public.custom_properties USING btree (created_by_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: custom_properties_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX custom_properties_name_idx ON public.custom_properties USING btree (record_kind, lower(name)) WHERE (archived_at IS NULL);


--
-- Name: custom_properties_target_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX custom_properties_target_kind_idx ON public.custom_properties USING btree (target_kind) WHERE (target_kind IS NOT NULL);


--
-- Name: custom_property_links_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX custom_property_links_target_idx ON public.custom_property_links USING btree (property_id, target_id);


--
-- Name: custom_property_values_record_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX custom_property_values_record_idx ON public.custom_property_values USING btree (record_id);


--
-- Name: customer_groups_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customer_groups_name_unique ON public.customer_groups USING btree (lower(btrim(name)));


--
-- Name: database_view_sets_personal_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX database_view_sets_personal_unique ON public.database_view_sets USING btree (register, user_id) WHERE (user_id IS NOT NULL);


--
-- Name: database_view_sets_shared_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX database_view_sets_shared_unique ON public.database_view_sets USING btree (register) WHERE (user_id IS NULL);


--
-- Name: database_view_sets_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX database_view_sets_user_idx ON public.database_view_sets USING btree (user_id);


--
-- Name: device_identifiers_device_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_identifiers_device_id_idx ON public.device_identifiers USING btree (device_id);


--
-- Name: device_identifiers_imei_prefix_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_identifiers_imei_prefix_idx ON public.device_identifiers USING btree (value text_pattern_ops) WHERE (identifier_type = 'imei'::text);


--
-- Name: device_identifiers_imei_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX device_identifiers_imei_unique ON public.device_identifiers USING btree (value) WHERE (identifier_type = 'imei'::text);


--
-- Name: device_identifiers_serial_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX device_identifiers_serial_unique ON public.device_identifiers USING btree (manufacturer_scope, value) WHERE (identifier_type = 'serial'::text);


--
-- Name: device_warranties_active_end_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_warranties_active_end_idx ON public.device_warranties USING btree (ends_on) WHERE ((status = 'active'::text) AND (ends_on IS NOT NULL));


--
-- Name: device_warranties_device_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX device_warranties_device_idx ON public.device_warranties USING btree (device_id);


--
-- Name: devices_location_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX devices_location_status_idx ON public.devices USING btree (location_id, status);


--
-- Name: devices_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX devices_status_idx ON public.devices USING btree (status);


--
-- Name: devices_variant_status_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX devices_variant_status_id_idx ON public.devices USING btree (variant_id, status, id);


--
-- Name: dining_tables_label_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dining_tables_label_unique ON public.dining_tables USING btree (lower(label));


--
-- Name: document_deliveries_document; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX document_deliveries_document ON public.document_deliveries USING btree (business_id, document_id, created_at DESC);


--
-- Name: document_deliveries_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX document_deliveries_due ON public.document_deliveries USING btree (retry_at, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'ready'::text, 'retry'::text, 'rendering'::text]));


--
-- Name: document_deliveries_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX document_deliveries_lease_idx ON public.document_deliveries USING btree (business_id, lease_until) WHERE (status = ANY (ARRAY['dispatching'::text, 'rendering'::text, 'ready'::text]));


--
-- Name: document_issue_sale_channels_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX document_issue_sale_channels_channel ON public.document_issue_sale_channels USING btree (channel_id);


--
-- Name: document_lines_variant_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX document_lines_variant_document_idx ON public.document_lines USING btree (variant_id, document_id) WHERE (variant_id IS NOT NULL);


--
-- Name: document_lot_allocations_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX document_lot_allocations_unique ON public.document_lot_allocations USING btree (document_id, variant_id, COALESCE(lot_id, 'legacy'::text), location_id);


--
-- Name: documents_effective_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_effective_date_idx ON public.documents USING btree (transaction_date, transaction_sequence);


--
-- Name: documents_originating_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_originating_idx ON public.documents USING btree (originating_document_id);


--
-- Name: documents_party_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_party_id_idx ON public.documents USING btree (party_id);


--
-- Name: documents_party_posted_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_party_posted_idx ON public.documents USING btree (party_id, doc_type) INCLUDE (transaction_date, posted_at) WHERE ((status = 'posted'::text) AND (posted_at IS NOT NULL));


--
-- Name: documents_period_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_period_id_idx ON public.documents USING btree (period_id);


--
-- Name: documents_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_status_idx ON public.documents USING btree (status);


--
-- Name: documents_type_posted_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_type_posted_idx ON public.documents USING btree (doc_type, posted_at DESC NULLS LAST, created_at DESC);


--
-- Name: expense_categories_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX expense_categories_name_unique ON public.expense_categories USING btree (lower(btrim(name)));


--
-- Name: fulfillment_events_record_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fulfillment_events_record_idx ON public.fulfillment_events USING btree (fulfillment_id, created_at, id);


--
-- Name: fulfillment_record_lines_document_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fulfillment_record_lines_document_line_idx ON public.fulfillment_record_lines USING btree (document_line_id);


--
-- Name: fulfillment_records_sale_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fulfillment_records_sale_idx ON public.fulfillment_records USING btree (sale_document_id, created_at, id);


--
-- Name: inventory_adjustment_lines_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_adjustment_lines_unique ON public.inventory_adjustment_lines USING btree (adjustment_id, variant_id, COALESCE(device_id, ''::text));


--
-- Name: inventory_locations_code_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_locations_code_unique ON public.inventory_locations USING btree (lower(code));


--
-- Name: inventory_locations_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_locations_name_unique ON public.inventory_locations USING btree (lower(name));


--
-- Name: inventory_lot_attributions_idempotency_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_lot_attributions_idempotency_unique ON public.inventory_lot_attributions USING btree (created_by_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: inventory_lot_events_balance_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_lot_events_balance_idx ON public.inventory_lot_events USING btree (variant_id, location_id, COALESCE(lot_id, 'legacy'::text));


--
-- Name: inventory_lot_events_lot_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_lot_events_lot_idx ON public.inventory_lot_events USING btree (lot_id, occurred_at);


--
-- Name: inventory_lots_identity_no_expiry_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_lots_identity_no_expiry_unique ON public.inventory_lots USING btree (variant_id, COALESCE(supplier_id, ''::text), lower(supplier_lot_code)) WHERE (expiry_date IS NULL);


--
-- Name: inventory_lots_identity_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_lots_identity_unique ON public.inventory_lots USING btree (variant_id, COALESCE(supplier_id, ''::text), lower(supplier_lot_code), expiry_date) WHERE (expiry_date IS NOT NULL);


--
-- Name: inventory_transfer_lines_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_transfer_lines_unique ON public.inventory_transfer_lines USING btree (transfer_id, variant_id, COALESCE(device_id, ''::text));


--
-- Name: inventory_transfers_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_transfers_status_idx ON public.inventory_transfers USING btree (status, updated_at DESC);


--
-- Name: invoice_drafts_open_creator_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_drafts_open_creator_recent_idx ON public.invoice_drafts USING btree (created_by_user_id, updated_at DESC, id DESC) WHERE (status = 'open'::text);


--
-- Name: invoice_drafts_open_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_drafts_open_recent_idx ON public.invoice_drafts USING btree (updated_at DESC, id DESC) WHERE (status = 'open'::text);


--
-- Name: invoice_payment_reminders_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_payment_reminders_document_idx ON public.invoice_payment_reminders USING btree (document_id, created_at DESC);


--
-- Name: invoice_payment_reminders_rate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_payment_reminders_rate_idx ON public.invoice_payment_reminders USING btree (document_id, recipient_email, created_at DESC);


--
-- Name: invoice_share_links_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_share_links_document_idx ON public.invoice_share_links USING btree (document_id, created_at DESC);


--
-- Name: journal_lines_account_amounts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX journal_lines_account_amounts_idx ON public.journal_lines USING btree (account_id) INCLUDE (journal_id, debit_amount, credit_amount);


--
-- Name: journal_lines_party_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX journal_lines_party_id_idx ON public.journal_lines USING btree (party_id);


--
-- Name: journals_effective_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX journals_effective_date_idx ON public.journals USING btree (transaction_date, transaction_sequence);


--
-- Name: journals_period_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX journals_period_id_idx ON public.journals USING btree (period_id);


--
-- Name: kitchen_tickets_done_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_done_recent_idx ON public.kitchen_tickets USING btree (done_at DESC, id DESC) WHERE (status = 'done'::text);


--
-- Name: kitchen_tickets_held_cart_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_held_cart_idx ON public.kitchen_tickets USING btree (held_cart_id) WHERE (held_cart_id IS NOT NULL);


--
-- Name: kitchen_tickets_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX kitchen_tickets_open_idx ON public.kitchen_tickets USING btree (created_at, id) WHERE (status <> 'done'::text);


--
-- Name: label_printers_author_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX label_printers_author_idempotency_key ON public.label_printers USING btree (created_by_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: option_choices_active_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX option_choices_active_name_unique ON public.option_choices USING btree (group_id, lower(name)) WHERE is_active;


--
-- Name: option_choices_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX option_choices_group_idx ON public.option_choices USING btree (group_id, sort_order);


--
-- Name: option_choices_ingredient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX option_choices_ingredient_idx ON public.option_choices USING btree (ingredient_variant_id) WHERE (ingredient_variant_id IS NOT NULL);


--
-- Name: option_groups_active_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX option_groups_active_name_unique ON public.option_groups USING btree (lower(name)) WHERE is_active;


--
-- Name: parties_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX parties_created_at_idx ON public.parties USING btree (created_at);


--
-- Name: parties_customer_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX parties_customer_group_idx ON public.parties USING btree (customer_group_id);


--
-- Name: parties_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX parties_name_idx ON public.parties USING btree (display_name);


--
-- Name: party_notes_author_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX party_notes_author_idempotency_key ON public.party_notes USING btree (created_by_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: party_notes_party_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX party_notes_party_recent_idx ON public.party_notes USING btree (party_id, created_at DESC, id DESC) WHERE (removed_at IS NULL);


--
-- Name: pos_held_carts_open_creator_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pos_held_carts_open_creator_recent_idx ON public.pos_held_carts USING btree (created_by_user_id, updated_at DESC, id DESC) WHERE (status = 'open'::text);


--
-- Name: pos_held_carts_open_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pos_held_carts_open_recent_idx ON public.pos_held_carts USING btree (updated_at DESC, id DESC) WHERE (status = 'open'::text);


--
-- Name: price_group_prices_service_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX price_group_prices_service_unique ON public.price_group_prices USING btree (price_group_id, service_id) WHERE (service_id IS NOT NULL);


--
-- Name: price_group_prices_variant_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX price_group_prices_variant_unique ON public.price_group_prices USING btree (price_group_id, variant_id) WHERE (variant_id IS NOT NULL);


--
-- Name: price_groups_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX price_groups_name_unique ON public.price_groups USING btree (lower(btrim(name)));


--
-- Name: price_groups_one_default; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX price_groups_one_default ON public.price_groups USING btree ((true)) WHERE is_default;


--
-- Name: product_images_one_primary_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX product_images_one_primary_idx ON public.product_images USING btree (variant_id) WHERE (is_primary AND is_active);


--
-- Name: product_images_variant_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_images_variant_id_idx ON public.product_images USING btree (variant_id, "position", id);


--
-- Name: product_option_groups_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_option_groups_group_idx ON public.product_option_groups USING btree (group_id);


--
-- Name: product_trims_product_name_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX product_trims_product_name_uniq ON public.product_trims USING btree (product_id, lower(name));


--
-- Name: products_brand_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_brand_id_idx ON public.products USING btree (brand_id);


--
-- Name: products_category_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_category_id_idx ON public.products USING btree (category_id);


--
-- Name: products_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_created_at_idx ON public.products USING btree (created_at);


--
-- Name: promotion_item_eligibilities_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX promotion_item_eligibilities_lookup_idx ON public.promotion_item_eligibilities USING btree (item_kind, item_id, promotion_id);


--
-- Name: promotions_active_window_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX promotions_active_window_idx ON public.promotions USING btree (starts_at, ends_at, priority DESC, id) WHERE is_active;


--
-- Name: purchase_order_receipt_lines_order_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_order_receipt_lines_order_line_idx ON public.purchase_order_receipt_lines USING btree (purchase_order_line_id);


--
-- Name: purchase_order_receipts_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_order_receipts_order_idx ON public.purchase_order_receipts USING btree (purchase_order_id, created_at, id);


--
-- Name: purchase_orders_supplier_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_orders_supplier_status_idx ON public.purchase_orders USING btree (supplier_id, status, updated_at DESC);


--
-- Name: quote_decline_receipts_work_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX quote_decline_receipts_work_idx ON public.quote_decline_receipts USING btree (work_item_id, declined_at DESC);


--
-- Name: quote_resource_grants_revision_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX quote_resource_grants_revision_idx ON public.quote_resource_grants USING btree (revision_id);


--
-- Name: recipe_lines_ingredient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipe_lines_ingredient_idx ON public.recipe_lines USING btree (ingredient_variant_id);


--
-- Name: recorded_settlements_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recorded_settlements_document_idx ON public.recorded_settlements USING btree (document_id);


--
-- Name: recorded_settlements_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recorded_settlements_session_idx ON public.recorded_settlements USING btree (cash_session_id);


--
-- Name: sale_credit_notes_original_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_credit_notes_original_idx ON public.sale_credit_notes USING btree (original_sale_id, status);


--
-- Name: sales_channels_customer_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_channels_customer_unique ON public.sales_channels USING btree (customer_id) WHERE (customer_id IS NOT NULL);


--
-- Name: sales_channels_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_channels_name_unique ON public.sales_channels USING btree (lower(name));


--
-- Name: sales_order_reservations_device_active_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_order_reservations_device_active_unique ON public.sales_order_reservations USING btree (device_id) WHERE ((device_id IS NOT NULL) AND (status = 'active'::text));


--
-- Name: sales_order_reservations_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_reservations_expiry_idx ON public.sales_order_reservations USING btree (status, expires_at) WHERE ((status = 'active'::text) AND (expires_at IS NOT NULL));


--
-- Name: sales_order_reservations_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_reservations_line_idx ON public.sales_order_reservations USING btree (work_line_id, status);


--
-- Name: sales_order_reservations_variant_location_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_reservations_variant_location_idx ON public.sales_order_reservations USING btree (variant_id, location_id, status);


--
-- Name: sales_order_reservations_work_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_reservations_work_idx ON public.sales_order_reservations USING btree (work_item_id, status);


--
-- Name: sales_work_fulfillments_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_work_fulfillments_item_idx ON public.sales_work_fulfillments USING btree (work_item_id, created_at);


--
-- Name: sales_work_items_party_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_work_items_party_idx ON public.sales_work_items USING btree (party_id);


--
-- Name: sales_work_items_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_work_items_status_idx ON public.sales_work_items USING btree (status, updated_at DESC);


--
-- Name: sales_work_lines_device_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_work_lines_device_unique ON public.sales_work_lines USING btree (work_item_id, device_id) WHERE (device_id IS NOT NULL);


--
-- Name: sales_work_lines_service_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_work_lines_service_unique ON public.sales_work_lines USING btree (work_item_id, service_id) WHERE (service_id IS NOT NULL);


--
-- Name: sales_work_lines_variant_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_work_lines_variant_unique ON public.sales_work_lines USING btree (work_item_id, variant_id) WHERE (kind = 'accessory'::text);


--
-- Name: services_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX services_created_at_idx ON public.services USING btree (created_at);


--
-- Name: sessions_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_expires_at_idx ON public.sessions USING btree (expires_at);


--
-- Name: sessions_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_user_id_idx ON public.sessions USING btree (user_id);


--
-- Name: stock_cost_events_device_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_device_idx ON public.stock_cost_events USING btree (device_id);


--
-- Name: stock_cost_events_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_document_idx ON public.stock_cost_events USING btree (document_id);


--
-- Name: stock_cost_events_location_seq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_location_seq_idx ON public.stock_cost_events USING btree (location_id, event_seq);


--
-- Name: stock_cost_events_location_variant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_location_variant_idx ON public.stock_cost_events USING btree (location_id, variant_id, occurred_at);


--
-- Name: stock_cost_events_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_occurred_idx ON public.stock_cost_events USING btree (occurred_at DESC, id DESC);


--
-- Name: stock_cost_events_onhand_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_onhand_idx ON public.stock_cost_events USING btree (location_id, variant_id) INCLUDE (quantity, value_amount) WHERE (device_id IS NULL);


--
-- Name: stock_cost_events_variant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_cost_events_variant_idx ON public.stock_cost_events USING btree (variant_id, occurred_at);


--
-- Name: stock_effective_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_effective_date_idx ON public.stock_cost_events USING btree (transaction_date, transaction_sequence);


--
-- Name: stocktake_count_lines_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktake_count_lines_unique ON public.stocktake_count_lines USING btree (session_id, variant_id, COALESCE(device_id, ''::text));


--
-- Name: stocktake_expected_lines_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktake_expected_lines_unique ON public.stocktake_expected_lines USING btree (session_id, variant_id, COALESCE(device_id, ''::text));


--
-- Name: stocktake_sessions_location_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stocktake_sessions_location_idx ON public.stocktake_sessions USING btree (location_id, created_at DESC);


--
-- Name: subledger_entries_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_document_idx ON public.subledger_entries USING btree (document_id);


--
-- Name: subledger_entries_due_provenance_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_due_provenance_idx ON public.subledger_entries USING btree (payment_terms_snapshot_source, entry_kind) WHERE (entry_kind = ANY (ARRAY['receivable'::text, 'payable'::text]));


--
-- Name: subledger_entries_due_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_due_queue_idx ON public.subledger_entries USING btree (entry_kind, due_on, created_at) WHERE ((open_amount > (0)::numeric) AND (entry_kind = ANY (ARRAY['receivable'::text, 'payable'::text])));


--
-- Name: subledger_entries_open_receivable_document_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_open_receivable_document_idx ON public.subledger_entries USING btree (document_id) WHERE ((entry_kind = 'receivable'::text) AND (open_amount > (0)::numeric));


--
-- Name: subledger_entries_party_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_party_idx ON public.subledger_entries USING btree (party_id, entry_kind);


--
-- Name: subledger_entries_receivable_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subledger_entries_receivable_due_idx ON public.subledger_entries USING btree (party_id, due_on) WHERE ((entry_kind = 'receivable'::text) AND (open_amount > (0)::numeric));


--
-- Name: users_one_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_one_owner ON public.users USING btree ((true)) WHERE (role = 'owner'::text);


--
-- Name: variant_reorder_policies_supplier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variant_reorder_policies_supplier_idx ON public.variant_reorder_policies USING btree (preferred_supplier_id);


--
-- Name: variants_barcode_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX variants_barcode_unique ON public.variants USING btree (barcode) WHERE (barcode IS NOT NULL);


--
-- Name: variants_base_unit_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variants_base_unit_idx ON public.variants USING btree (base_unit_id);


--
-- Name: variants_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variants_product_id_idx ON public.variants USING btree (product_id);


--
-- Name: variants_trim_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX variants_trim_id_idx ON public.variants USING btree (trim_id);


--
-- Name: warranty_claim_events_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX warranty_claim_events_claim_idx ON public.warranty_claim_events USING btree (claim_id, created_at);


--
-- Name: warranty_claims_warranty_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX warranty_claims_warranty_idx ON public.warranty_claims USING btree (warranty_id);


--
-- Name: console_audit console_audit_no_truncate; Type: TRIGGER; Schema: kawave_control; Owner: -
--

CREATE TRIGGER console_audit_no_truncate BEFORE TRUNCATE ON kawave_control.console_audit FOR EACH STATEMENT EXECUTE FUNCTION kawave_control.console_audit_append_only();


--
-- Name: console_audit console_audit_no_update_delete; Type: TRIGGER; Schema: kawave_control; Owner: -
--

CREATE TRIGGER console_audit_no_update_delete BEFORE DELETE OR UPDATE ON kawave_control.console_audit FOR EACH ROW EXECUTE FUNCTION kawave_control.console_audit_append_only();


--
-- Name: console_shop_notes console_shop_notes_keep_rows; Type: TRIGGER; Schema: kawave_control; Owner: -
--

CREATE TRIGGER console_shop_notes_keep_rows BEFORE DELETE OR UPDATE ON kawave_control.console_shop_notes FOR EACH ROW EXECUTE FUNCTION kawave_control.console_shop_notes_keep();


--
-- Name: console_shop_notes console_shop_notes_no_truncate; Type: TRIGGER; Schema: kawave_control; Owner: -
--

CREATE TRIGGER console_shop_notes_no_truncate BEFORE TRUNCATE ON kawave_control.console_shop_notes FOR EACH STATEMENT EXECUTE FUNCTION kawave_control.console_shop_notes_keep();


--
-- Name: allocations allocations_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER allocations_date_immutable BEFORE UPDATE ON public.allocations FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: allocations allocations_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER allocations_transaction_date BEFORE INSERT ON public.allocations FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: audit_events audit_events_capture_actor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_events_capture_actor BEFORE INSERT ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.capture_audit_actor();


--
-- Name: audit_events audit_events_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_events_immutable BEFORE DELETE OR UPDATE ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: audit_events audit_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON public.audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: audit_events audit_events_stamp_record; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_events_stamp_record AFTER INSERT ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.stamp_record_from_audit();


--
-- Name: business_logo_assets business_logo_assets_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER business_logo_assets_immutable BEFORE DELETE OR UPDATE ON public.business_logo_assets FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: business_logo_assets business_logo_assets_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER business_logo_assets_no_truncate BEFORE TRUNCATE ON public.business_logo_assets FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: calendar_events calendar_events_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER calendar_events_guard BEFORE DELETE OR UPDATE ON public.calendar_events FOR EACH ROW EXECUTE FUNCTION public.guard_calendar_event();


--
-- Name: calendar_events calendar_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER calendar_events_no_truncate BEFORE TRUNCATE ON public.calendar_events FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_calendar_events_truncate();


--
-- Name: cash_sessions cash_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cash_date_immutable BEFORE UPDATE ON public.cash_sessions FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: cash_sessions cash_opening_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cash_opening_transaction_date BEFORE INSERT ON public.cash_sessions FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: cash_session_z_reports cash_session_z_reports_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cash_session_z_reports_immutable BEFORE DELETE OR UPDATE ON public.cash_session_z_reports FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: cash_session_z_reports cash_session_z_reports_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cash_session_z_reports_insert_guard BEFORE INSERT ON public.cash_session_z_reports FOR EACH ROW EXECUTE FUNCTION public.guard_cash_session_z_reports();


--
-- Name: cash_session_z_reports cash_session_z_reports_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cash_session_z_reports_no_truncate BEFORE TRUNCATE ON public.cash_session_z_reports FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: catalog_base_units catalog_base_units_active_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER catalog_base_units_active_guard BEFORE UPDATE OF is_active ON public.catalog_base_units FOR EACH ROW EXECUTE FUNCTION public.enforce_referenced_base_unit_active();


--
-- Name: catalog_pack_versions catalog_pack_versions_immutable_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER catalog_pack_versions_immutable_guard BEFORE DELETE OR UPDATE ON public.catalog_pack_versions FOR EACH ROW EXECUTE FUNCTION public.protect_catalog_pack_version_identity();


--
-- Name: catalog_pack_versions catalog_pack_versions_variant_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER catalog_pack_versions_variant_guard BEFORE INSERT ON public.catalog_pack_versions FOR EACH ROW EXECUTE FUNCTION public.enforce_catalog_pack_variant_configuration();


--
-- Name: devices devices_location_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER devices_location_active BEFORE INSERT OR UPDATE OF location_id ON public.devices FOR EACH ROW WHEN ((new.location_id IS NOT NULL)) EXECUTE FUNCTION public.require_active_stock_location();


--
-- Name: document_artifact_requests document_artifact_requests_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_artifact_requests_immutable BEFORE DELETE OR UPDATE ON public.document_artifact_requests FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_artifact_requests document_artifact_requests_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_artifact_requests_no_truncate BEFORE TRUNCATE ON public.document_artifact_requests FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_artifacts document_artifacts_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_artifacts_immutable BEFORE DELETE OR UPDATE ON public.document_artifacts FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_artifacts document_artifacts_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_artifacts_no_truncate BEFORE TRUNCATE ON public.document_artifacts FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_corrections document_corrections_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_corrections_immutable BEFORE DELETE OR UPDATE ON public.document_corrections FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_corrections document_corrections_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_corrections_insert_guard BEFORE INSERT ON public.document_corrections FOR EACH ROW EXECUTE FUNCTION public.guard_document_correction_insert();


--
-- Name: document_corrections document_corrections_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_corrections_no_truncate BEFORE TRUNCATE ON public.document_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_deliveries document_deliveries_input_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_deliveries_input_immutable BEFORE DELETE OR UPDATE ON public.document_deliveries FOR EACH ROW EXECUTE FUNCTION public.document_delivery_input_immutable();


--
-- Name: document_deliveries document_deliveries_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_deliveries_no_truncate BEFORE TRUNCATE ON public.document_deliveries FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_attempts document_delivery_attempts_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_attempts_no_truncate BEFORE TRUNCATE ON public.document_delivery_attempts FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_attempts document_delivery_attempts_retained; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_attempts_retained BEFORE DELETE OR UPDATE ON public.document_delivery_attempts FOR EACH ROW EXECUTE FUNCTION public.document_delivery_attempt_retained();


--
-- Name: document_delivery_confirmations document_delivery_confirmations_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_confirmations_immutable BEFORE DELETE OR UPDATE ON public.document_delivery_confirmations FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_confirmations document_delivery_confirmations_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_confirmations_no_truncate BEFORE TRUNCATE ON public.document_delivery_confirmations FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_deadletters document_delivery_deadletters_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_deadletters_immutable BEFORE DELETE OR UPDATE ON public.document_delivery_deadletters FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_deadletters document_delivery_deadletters_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_deadletters_no_truncate BEFORE TRUNCATE ON public.document_delivery_deadletters FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_events document_delivery_events_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_events_immutable BEFORE DELETE OR UPDATE ON public.document_delivery_events FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_events document_delivery_events_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_events_no_truncate BEFORE TRUNCATE ON public.document_delivery_events FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_retry_requests document_delivery_retry_requests_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_retry_requests_immutable BEFORE DELETE OR UPDATE ON public.document_delivery_retry_requests FOR EACH ROW EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_delivery_retry_requests document_delivery_retry_requests_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_delivery_retry_requests_no_truncate BEFORE TRUNCATE ON public.document_delivery_retry_requests FOR EACH STATEMENT EXECUTE FUNCTION public.document_delivery_immutable();


--
-- Name: document_event_outbox document_event_outbox_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_event_outbox_immutable BEFORE DELETE OR UPDATE ON public.document_event_outbox FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_event_outbox document_event_outbox_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_event_outbox_no_truncate BEFORE TRUNCATE ON public.document_event_outbox FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_presentations document_issue_presentations_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_presentations_immutable BEFORE DELETE OR UPDATE ON public.document_issue_presentations FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_presentations document_issue_presentations_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_presentations_insert_guard BEFORE INSERT ON public.document_issue_presentations FOR EACH ROW EXECUTE FUNCTION public.guard_document_issue_presentation();


--
-- Name: document_issue_presentations document_issue_presentations_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_presentations_no_truncate BEFORE TRUNCATE ON public.document_issue_presentations FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_sale_channels document_issue_sale_channels_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_sale_channels_immutable BEFORE DELETE OR UPDATE ON public.document_issue_sale_channels FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_sale_channels document_issue_sale_channels_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_sale_channels_insert_guard BEFORE INSERT ON public.document_issue_sale_channels FOR EACH ROW EXECUTE FUNCTION public.guard_document_issue_sale_channels();


--
-- Name: document_issue_sale_channels document_issue_sale_channels_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_sale_channels_no_truncate BEFORE TRUNCATE ON public.document_issue_sale_channels FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_service_facts document_issue_service_facts_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_service_facts_immutable BEFORE DELETE OR UPDATE ON public.document_issue_service_facts FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_service_facts document_issue_service_facts_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_service_facts_insert_guard BEFORE INSERT ON public.document_issue_service_facts FOR EACH ROW EXECUTE FUNCTION public.guard_document_issue_service_facts();


--
-- Name: document_issue_service_facts document_issue_service_facts_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_service_facts_no_truncate BEFORE TRUNCATE ON public.document_issue_service_facts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_snapshots document_issue_snapshot_seal; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER document_issue_snapshot_seal AFTER INSERT ON public.document_issue_snapshots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.seal_document_render_snapshot();


--
-- Name: document_issue_snapshots document_issue_snapshots_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_snapshots_immutable BEFORE DELETE OR UPDATE ON public.document_issue_snapshots FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_issue_snapshots document_issue_snapshots_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_issue_snapshots_no_truncate BEFORE TRUNCATE ON public.document_issue_snapshots FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_lines document_lines_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_lines_no_truncate BEFORE TRUNCATE ON public.document_lines FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_lines document_lines_render_seal; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_lines_render_seal BEFORE INSERT OR DELETE OR UPDATE ON public.document_lines FOR EACH ROW EXECUTE FUNCTION public.guard_sealed_document_line();


--
-- Name: document_lines document_lines_variant_history_lock; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_lines_variant_history_lock BEFORE INSERT OR UPDATE OF variant_id ON public.document_lines FOR EACH ROW EXECUTE FUNCTION public.lock_variant_for_quantity_history();


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_payment_terms_overrides_immutable BEFORE DELETE OR UPDATE ON public.document_payment_terms_overrides FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_payment_terms_overrides_insert_guard BEFORE INSERT ON public.document_payment_terms_overrides FOR EACH ROW EXECUTE FUNCTION public.guard_document_payment_terms_override();


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_payment_terms_overrides_no_truncate BEFORE TRUNCATE ON public.document_payment_terms_overrides FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_render_revisions document_render_revisions_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_render_revisions_immutable BEFORE DELETE OR UPDATE ON public.document_render_revisions FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_render_revisions document_render_revisions_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_render_revisions_insert_guard BEFORE INSERT ON public.document_render_revisions FOR EACH ROW EXECUTE FUNCTION public.guard_document_render_revision_insert();


--
-- Name: document_render_revisions document_render_revisions_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_render_revisions_no_truncate BEFORE TRUNCATE ON public.document_render_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_render_snapshots document_render_snapshots_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_render_snapshots_immutable BEFORE DELETE OR UPDATE ON public.document_render_snapshots FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: document_render_snapshots document_render_snapshots_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER document_render_snapshots_no_truncate BEFORE TRUNCATE ON public.document_render_snapshots FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: documents documents_currency_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER documents_currency_guard BEFORE INSERT OR UPDATE OF status, currency ON public.documents FOR EACH ROW EXECUTE FUNCTION public.guard_document_currency();


--
-- Name: documents documents_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER documents_date_immutable BEFORE UPDATE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: documents documents_posted_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER documents_posted_guard BEFORE DELETE OR UPDATE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.forbid_posted_document_mutation();


--
-- Name: documents documents_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER documents_transaction_date BEFORE INSERT OR UPDATE OF status ON public.documents FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: inventory_locations inventory_locations_active_serialization; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_locations_active_serialization BEFORE UPDATE OF is_active ON public.inventory_locations FOR EACH STATEMENT EXECUTE FUNCTION public.serialize_inventory_location_state();


--
-- Name: inventory_locations inventory_locations_current_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_locations_current_active BEFORE UPDATE OF is_active ON public.inventory_locations FOR EACH ROW EXECUTE FUNCTION public.protect_current_location();


--
-- Name: inventory_locations inventory_locations_stocked_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_locations_stocked_active BEFORE UPDATE OF is_active ON public.inventory_locations FOR EACH ROW EXECUTE FUNCTION public.protect_stocked_location();


--
-- Name: inventory_lot_events inventory_lot_events_made_to_order; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_lot_events_made_to_order BEFORE INSERT ON public.inventory_lot_events FOR EACH ROW EXECUTE FUNCTION public.refuse_made_to_order_stock();


--
-- Name: inventory_lots inventory_lots_made_to_order; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_lots_made_to_order BEFORE INSERT ON public.inventory_lots FOR EACH ROW EXECUTE FUNCTION public.refuse_made_to_order_stock();


--
-- Name: invoice_drafts invoice_drafts_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_drafts_guard BEFORE DELETE OR UPDATE ON public.invoice_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_draft();


--
-- Name: invoice_drafts invoice_drafts_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_drafts_no_truncate BEFORE TRUNCATE ON public.invoice_drafts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_invoice_draft_truncate();


--
-- Name: invoice_payment_reminders invoice_payment_reminders_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_payment_reminders_immutable BEFORE DELETE OR UPDATE ON public.invoice_payment_reminders FOR EACH ROW EXECUTE FUNCTION public.protect_invoice_followup_fact();


--
-- Name: invoice_payment_reminders invoice_payment_reminders_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_payment_reminders_no_truncate BEFORE TRUNCATE ON public.invoice_payment_reminders FOR EACH STATEMENT EXECUTE FUNCTION public.protect_invoice_followup_fact();


--
-- Name: invoice_share_links invoice_share_links_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_share_links_guard BEFORE DELETE OR UPDATE ON public.invoice_share_links FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_share_link();


--
-- Name: invoice_share_links invoice_share_links_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_share_links_no_truncate BEFORE TRUNCATE ON public.invoice_share_links FOR EACH STATEMENT EXECUTE FUNCTION public.protect_invoice_followup_fact();


--
-- Name: journal_lines journal_lines_balanced; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT OR UPDATE ON public.journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_journal_balanced();


--
-- Name: journal_lines journal_lines_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON public.journal_lines FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: journal_lines journal_lines_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON public.journal_lines FOR EACH ROW EXECUTE FUNCTION public.guard_journal_line_update();


--
-- Name: journals journals_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journals_date_immutable BEFORE UPDATE ON public.journals FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: journals journals_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journals_no_delete BEFORE DELETE ON public.journals FOR EACH ROW EXECUTE FUNCTION public.forbid_ledger_mutation();


--
-- Name: journals journals_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journals_no_update BEFORE UPDATE ON public.journals FOR EACH ROW EXECUTE FUNCTION public.guard_journal_update();


--
-- Name: journals journals_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER journals_transaction_date BEFORE INSERT ON public.journals FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: kitchen_ticket_lines kitchen_ticket_lines_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER kitchen_ticket_lines_immutable BEFORE DELETE OR UPDATE ON public.kitchen_ticket_lines FOR EACH ROW EXECUTE FUNCTION public.forbid_kitchen_ticket_line_change();


--
-- Name: kitchen_ticket_lines kitchen_ticket_lines_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER kitchen_ticket_lines_no_truncate BEFORE TRUNCATE ON public.kitchen_ticket_lines FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_kitchen_ticket_line_change();


--
-- Name: kitchen_tickets kitchen_tickets_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER kitchen_tickets_guard BEFORE DELETE OR UPDATE ON public.kitchen_tickets FOR EACH ROW EXECUTE FUNCTION public.guard_kitchen_ticket();


--
-- Name: kitchen_tickets kitchen_tickets_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER kitchen_tickets_no_truncate BEFORE TRUNCATE ON public.kitchen_tickets FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_kitchen_ticket_line_change();


--
-- Name: option_choices option_choices_ingredient_valid; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER option_choices_ingredient_valid BEFORE INSERT OR UPDATE OF ingredient_variant_id ON public.option_choices FOR EACH ROW EXECUTE FUNCTION public.refuse_invalid_choice_ingredient();


--
-- Name: party_notes party_notes_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER party_notes_guard BEFORE DELETE OR UPDATE ON public.party_notes FOR EACH ROW EXECUTE FUNCTION public.guard_party_note();


--
-- Name: party_notes party_notes_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER party_notes_no_truncate BEFORE TRUNCATE ON public.party_notes FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_party_notes_truncate();


--
-- Name: pos_held_carts pos_held_carts_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER pos_held_carts_guard BEFORE DELETE OR UPDATE ON public.pos_held_carts FOR EACH ROW EXECUTE FUNCTION public.guard_pos_held_cart();


--
-- Name: pos_held_carts pos_held_carts_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER pos_held_carts_no_truncate BEFORE TRUNCATE ON public.pos_held_carts FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_pos_held_cart_truncate();


--
-- Name: pos_held_carts pos_held_carts_order_number_fixed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER pos_held_carts_order_number_fixed BEFORE UPDATE ON public.pos_held_carts FOR EACH ROW EXECUTE FUNCTION public.guard_pos_held_cart_order_number();


--
-- Name: purchase_order_lines purchase_order_lines_confirmed_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_order_lines_confirmed_immutable BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION public.protect_purchase_order_line_snapshots();


--
-- Name: purchase_order_receipt_lines purchase_order_receipt_lines_no_update_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_order_receipt_lines_no_update_delete BEFORE DELETE OR UPDATE ON public.purchase_order_receipt_lines FOR EACH ROW EXECUTE FUNCTION public.forbid_purchase_order_receipt_mutation();


--
-- Name: purchase_order_receipts purchase_order_receipts_no_update_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_order_receipts_no_update_delete BEFORE DELETE OR UPDATE ON public.purchase_order_receipts FOR EACH ROW EXECUTE FUNCTION public.forbid_purchase_order_receipt_mutation();


--
-- Name: quote_approval_receipts quote_approval_receipt_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_approval_receipt_immutable BEFORE DELETE OR UPDATE ON public.quote_approval_receipts FOR EACH ROW EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_approval_receipts quote_approval_receipt_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_approval_receipt_no_truncate BEFORE TRUNCATE ON public.quote_approval_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_decline_receipts quote_decline_receipt_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_decline_receipt_immutable BEFORE DELETE OR UPDATE ON public.quote_decline_receipts FOR EACH ROW EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_decline_receipts quote_decline_receipt_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_decline_receipt_no_truncate BEFORE TRUNCATE ON public.quote_decline_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_mutation_requests quote_request_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_request_immutable BEFORE DELETE OR UPDATE ON public.quote_mutation_requests FOR EACH ROW EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_mutation_requests quote_request_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_request_no_truncate BEFORE TRUNCATE ON public.quote_mutation_requests FOR EACH STATEMENT EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_resource_grants quote_resource_grant_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_resource_grant_immutable BEFORE DELETE OR UPDATE ON public.quote_resource_grants FOR EACH ROW EXECUTE FUNCTION public.protect_quote_resource_grant();


--
-- Name: quote_resource_grants quote_resource_grant_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_resource_grant_no_truncate BEFORE TRUNCATE ON public.quote_resource_grants FOR EACH STATEMENT EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_revisions quote_revision_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_revision_no_truncate BEFORE TRUNCATE ON public.quote_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.protect_quote_immutable_fact();


--
-- Name: quote_revisions quote_revision_snapshot_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quote_revision_snapshot_immutable BEFORE DELETE OR UPDATE ON public.quote_revisions FOR EACH ROW EXECUTE FUNCTION public.protect_quote_revision_snapshot();


--
-- Name: recipe_lines recipe_lines_valid; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recipe_lines_valid BEFORE INSERT OR UPDATE ON public.recipe_lines FOR EACH ROW EXECUTE FUNCTION public.refuse_invalid_recipe_line();


--
-- Name: recorded_settlements recorded_settlement_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recorded_settlement_date_immutable BEFORE UPDATE ON public.recorded_settlements FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: recorded_settlements recorded_settlement_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER recorded_settlement_transaction_date BEFORE INSERT ON public.recorded_settlements FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: sale_credit_note_commands sale_credit_note_commands_history; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_note_commands_history BEFORE DELETE OR UPDATE ON public.sale_credit_note_commands FOR EACH ROW EXECUTE FUNCTION public.s4_guard_credit_history();


--
-- Name: sale_credit_note_commands sale_credit_note_commands_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_note_commands_no_truncate BEFORE TRUNCATE ON public.sale_credit_note_commands FOR EACH STATEMENT EXECUTE FUNCTION public.s4_reject_credit_truncate();


--
-- Name: sale_credit_note_lines sale_credit_note_lines_draft_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_note_lines_draft_insert BEFORE INSERT ON public.sale_credit_note_lines FOR EACH ROW EXECUTE FUNCTION public.s4_guard_credit_line_insert();


--
-- Name: sale_credit_note_lines sale_credit_note_lines_history; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_note_lines_history BEFORE DELETE OR UPDATE ON public.sale_credit_note_lines FOR EACH ROW EXECUTE FUNCTION public.s4_guard_credit_history();


--
-- Name: sale_credit_note_lines sale_credit_note_lines_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_note_lines_no_truncate BEFORE TRUNCATE ON public.sale_credit_note_lines FOR EACH STATEMENT EXECUTE FUNCTION public.s4_reject_credit_truncate();


--
-- Name: sale_credit_note_lines sale_credit_note_lines_total; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER sale_credit_note_lines_total AFTER INSERT ON public.sale_credit_note_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.s4_check_credit_total();


--
-- Name: sale_credit_notes sale_credit_notes_history; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_notes_history BEFORE DELETE OR UPDATE ON public.sale_credit_notes FOR EACH ROW EXECUTE FUNCTION public.s4_guard_credit_history();


--
-- Name: sale_credit_notes sale_credit_notes_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sale_credit_notes_no_truncate BEFORE TRUNCATE ON public.sale_credit_notes FOR EACH STATEMENT EXECUTE FUNCTION public.s4_reject_credit_truncate();


--
-- Name: sale_credit_notes sale_credit_notes_total; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER sale_credit_notes_total AFTER INSERT OR UPDATE ON public.sale_credit_notes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.s4_check_credit_total();


--
-- Name: sales_channels sales_channels_never_deleted; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sales_channels_never_deleted BEFORE DELETE ON public.sales_channels FOR EACH ROW EXECUTE FUNCTION public.refuse_sales_channel_delete();


--
-- Name: sales_channels sales_channels_no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sales_channels_no_truncate BEFORE TRUNCATE ON public.sales_channels FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_sales_channel_delete();


--
-- Name: sales_order_reservations sales_order_reservations_made_to_order; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sales_order_reservations_made_to_order BEFORE INSERT ON public.sales_order_reservations FOR EACH ROW EXECUTE FUNCTION public.refuse_made_to_order_stock();


--
-- Name: sales_work_lines sales_work_lines_non_draft_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sales_work_lines_non_draft_immutable BEFORE INSERT OR DELETE OR UPDATE ON public.sales_work_lines FOR EACH ROW EXECUTE FUNCTION public.protect_sales_work_line_snapshots();


--
-- Name: shop_settings shop_settings_current_location_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER shop_settings_current_location_active BEFORE INSERT OR UPDATE OF current_location_id ON public.shop_settings FOR EACH ROW EXECUTE FUNCTION public.require_active_current_location();


--
-- Name: shop_settings shop_settings_locale_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER shop_settings_locale_guard BEFORE UPDATE OF country_code, time_zone, base_currency, money_scale ON public.shop_settings FOR EACH ROW EXECUTE FUNCTION public.guard_shop_locale();


--
-- Name: shop_settings shop_settings_location_serialization; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER shop_settings_location_serialization BEFORE UPDATE OF current_location_id ON public.shop_settings FOR EACH STATEMENT EXECUTE FUNCTION public.serialize_inventory_location_state();


--
-- Name: shop_settings shop_settings_money_scale_applied; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER shop_settings_money_scale_applied AFTER UPDATE OF money_scale ON public.shop_settings FOR EACH ROW EXECUTE FUNCTION public.apply_shop_money_scale();


--
-- Name: stock_cost_events stock_cost_events_location_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_cost_events_location_active BEFORE INSERT OR UPDATE OF location_id ON public.stock_cost_events FOR EACH ROW EXECUTE FUNCTION public.require_active_stock_location();


--
-- Name: stock_cost_events stock_cost_events_made_to_order; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_cost_events_made_to_order BEFORE INSERT ON public.stock_cost_events FOR EACH ROW EXECUTE FUNCTION public.refuse_made_to_order_stock();


--
-- Name: stock_cost_events stock_cost_events_variant_history_lock; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_cost_events_variant_history_lock BEFORE INSERT OR UPDATE OF variant_id ON public.stock_cost_events FOR EACH ROW EXECUTE FUNCTION public.lock_variant_for_quantity_history();


--
-- Name: stock_cost_events stock_date_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_date_immutable BEFORE UPDATE ON public.stock_cost_events FOR EACH ROW EXECUTE FUNCTION public.forbid_transaction_date_change();


--
-- Name: stock_cost_events stock_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_transaction_date BEFORE INSERT ON public.stock_cost_events FOR EACH ROW EXECUTE FUNCTION public.bind_economic_transaction_date();


--
-- Name: subledger_entries subledger_entries_facts_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER subledger_entries_facts_guard BEFORE UPDATE ON public.subledger_entries FOR EACH ROW EXECUTE FUNCTION public.guard_subledger_entry_update();


--
-- Name: subledger_entries subledger_transaction_date; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER subledger_transaction_date BEFORE INSERT ON public.subledger_entries FOR EACH ROW EXECUTE FUNCTION public.require_subledger_date_context();


--
-- Name: variant_lot_settings variant_lot_settings_made_to_order; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER variant_lot_settings_made_to_order BEFORE INSERT OR UPDATE OF lot_tracking ON public.variant_lot_settings FOR EACH ROW WHEN (new.lot_tracking) EXECUTE FUNCTION public.refuse_made_to_order_stock();


--
-- Name: variants variants_base_unit_assignment_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER variants_base_unit_assignment_guard BEFORE INSERT OR UPDATE OF base_unit_id, tracking_mode, required_identifier_kind, stock_precision_class ON public.variants FOR EACH ROW EXECUTE FUNCTION public.enforce_variant_base_unit_assignment();


--
-- Name: variants variants_made_to_order_without_stock; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER variants_made_to_order_without_stock BEFORE UPDATE OF stock_mode ON public.variants FOR EACH ROW EXECUTE FUNCTION public.refuse_made_to_order_with_stock();


--
-- Name: variants variants_recipe_mode; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER variants_recipe_mode BEFORE UPDATE OF stock_mode, tracking_mode ON public.variants FOR EACH ROW EXECUTE FUNCTION public.refuse_recipe_mode_change();


--
-- Name: variants variants_reorder_policy_semantics_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER variants_reorder_policy_semantics_guard BEFORE UPDATE OF base_unit_id, tracking_mode ON public.variants FOR EACH ROW EXECUTE FUNCTION public.protect_reorder_policy_semantics();


--
-- Name: business_allowances business_allowances_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_allowances
    ADD CONSTRAINT business_allowances_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: business_allowances business_allowances_created_by_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_allowances
    ADD CONSTRAINT business_allowances_created_by_operator_id_fkey FOREIGN KEY (created_by_operator_id) REFERENCES kawave_control.console_operators(operator_id);


--
-- Name: business_plans business_plans_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_plans
    ADD CONSTRAINT business_plans_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: business_plans business_plans_plan_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.business_plans
    ADD CONSTRAINT business_plans_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES kawave_control.console_plans(plan_id);


--
-- Name: console_announcement_dismissals console_announcement_dismissals_announcement_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_announcement_dismissals
    ADD CONSTRAINT console_announcement_dismissals_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES kawave_control.console_announcements(announcement_id) ON DELETE CASCADE;


--
-- Name: console_announcement_dismissals console_announcement_dismissals_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_announcement_dismissals
    ADD CONSTRAINT console_announcement_dismissals_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id) ON DELETE CASCADE;


--
-- Name: console_notices console_notices_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_notices
    ADD CONSTRAINT console_notices_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES kawave_control.console_operators(operator_id) ON DELETE CASCADE;


--
-- Name: console_operator_photos console_operator_photos_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_operator_photos
    ADD CONSTRAINT console_operator_photos_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES kawave_control.console_operators(operator_id) ON DELETE CASCADE;


--
-- Name: console_operator_two_factor console_operator_two_factor_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_operator_two_factor
    ADD CONSTRAINT console_operator_two_factor_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES kawave_control.console_operators(operator_id) ON DELETE CASCADE;


--
-- Name: console_sessions console_sessions_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_sessions
    ADD CONSTRAINT console_sessions_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES kawave_control.console_operators(operator_id) ON DELETE CASCADE;


--
-- Name: console_setup_links console_setup_links_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_setup_links
    ADD CONSTRAINT console_setup_links_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES kawave_control.console_operators(operator_id) ON DELETE CASCADE;


--
-- Name: console_shop_notes console_shop_notes_author_operator_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_shop_notes
    ADD CONSTRAINT console_shop_notes_author_operator_id_fkey FOREIGN KEY (author_operator_id) REFERENCES kawave_control.console_operators(operator_id);


--
-- Name: console_shop_notes console_shop_notes_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.console_shop_notes
    ADD CONSTRAINT console_shop_notes_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: identity_links identity_links_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identity_links
    ADD CONSTRAINT identity_links_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: identity_two_factor identity_two_factor_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.identity_two_factor
    ADD CONSTRAINT identity_two_factor_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id) ON DELETE CASCADE;


--
-- Name: invitations invitations_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.invitations
    ADD CONSTRAINT invitations_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: invitations invitations_issued_by_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.invitations
    ADD CONSTRAINT invitations_issued_by_identity_id_fkey FOREIGN KEY (issued_by_identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: invitations invitations_recipient_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.invitations
    ADD CONSTRAINT invitations_recipient_identity_id_fkey FOREIGN KEY (recipient_identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: lifecycle_caps lifecycle_caps_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.lifecycle_caps
    ADD CONSTRAINT lifecycle_caps_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: lifecycle_caps lifecycle_caps_intent_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.lifecycle_caps
    ADD CONSTRAINT lifecycle_caps_intent_id_fkey FOREIGN KEY (intent_id) REFERENCES kawave_control.signup_intents(intent_id);


--
-- Name: membership_commands membership_commands_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.membership_commands
    ADD CONSTRAINT membership_commands_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: membership_commands membership_commands_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.membership_commands
    ADD CONSTRAINT membership_commands_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: memberships memberships_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.memberships
    ADD CONSTRAINT memberships_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: memberships memberships_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.memberships
    ADD CONSTRAINT memberships_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: oidc_flows oidc_flows_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.oidc_flows
    ADD CONSTRAINT oidc_flows_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: provisions provisions_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.provisions
    ADD CONSTRAINT provisions_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id) ON DELETE CASCADE;


--
-- Name: sessions sessions_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.sessions
    ADD CONSTRAINT sessions_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: sessions sessions_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.sessions
    ADD CONSTRAINT sessions_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: shop_exports shop_exports_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.shop_exports
    ADD CONSTRAINT shop_exports_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: shop_exports shop_exports_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.shop_exports
    ADD CONSTRAINT shop_exports_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: support_requests support_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.support_requests
    ADD CONSTRAINT support_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES kawave_control.businesses(business_id);


--
-- Name: support_requests support_requests_identity_id_fkey; Type: FK CONSTRAINT; Schema: kawave_control; Owner: -
--

ALTER TABLE ONLY kawave_control.support_requests
    ADD CONSTRAINT support_requests_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES kawave_control.identities(identity_id);


--
-- Name: accounting_periods accounting_periods_closed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_closed_by_user_id_fkey FOREIGN KEY (closed_by_user_id) REFERENCES public.users(id);


--
-- Name: accounting_periods accounting_periods_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.accounting_periods
    ADD CONSTRAINT accounting_periods_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: allocations allocations_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: allocations allocations_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: allocations allocations_source_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_source_entry_id_fkey FOREIGN KEY (source_entry_id) REFERENCES public.subledger_entries(id);


--
-- Name: allocations allocations_target_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.allocations
    ADD CONSTRAINT allocations_target_entry_id_fkey FOREIGN KEY (target_entry_id) REFERENCES public.subledger_entries(id);


--
-- Name: brands brands_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: built_in_property_labels built_in_property_labels_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.built_in_property_labels
    ADD CONSTRAINT built_in_property_labels_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: business_logo_assets business_logo_assets_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_logo_assets
    ADD CONSTRAINT business_logo_assets_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: calendar_events calendar_events_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_events
    ADD CONSTRAINT calendar_events_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: calendar_events calendar_events_removed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_events
    ADD CONSTRAINT calendar_events_removed_by_user_id_fkey FOREIGN KEY (removed_by_user_id) REFERENCES public.users(id);


--
-- Name: calendar_events calendar_events_resource_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_events
    ADD CONSTRAINT calendar_events_resource_user_id_fkey FOREIGN KEY (resource_user_id) REFERENCES public.users(id);


--
-- Name: calendar_events calendar_events_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_events
    ADD CONSTRAINT calendar_events_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: card_settlement_sources card_settlement_sources_card_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlement_sources
    ADD CONSTRAINT card_settlement_sources_card_settlement_id_fkey FOREIGN KEY (card_settlement_id) REFERENCES public.card_settlements(id);


--
-- Name: card_settlement_sources card_settlement_sources_recorded_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlement_sources
    ADD CONSTRAINT card_settlement_sources_recorded_settlement_id_fkey FOREIGN KEY (recorded_settlement_id) REFERENCES public.recorded_settlements(id);


--
-- Name: card_settlements card_settlements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlements
    ADD CONSTRAINT card_settlements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: card_settlements card_settlements_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlements
    ADD CONSTRAINT card_settlements_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: card_settlements card_settlements_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.card_settlements
    ADD CONSTRAINT card_settlements_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: cash_session_movements cash_session_movements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_movements
    ADD CONSTRAINT cash_session_movements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: cash_session_movements cash_session_movements_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_movements
    ADD CONSTRAINT cash_session_movements_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: cash_session_movements cash_session_movements_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_movements
    ADD CONSTRAINT cash_session_movements_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: cash_session_movements cash_session_movements_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_movements
    ADD CONSTRAINT cash_session_movements_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.cash_sessions(id);


--
-- Name: cash_session_z_reports cash_session_z_reports_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_session_z_reports
    ADD CONSTRAINT cash_session_z_reports_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.cash_sessions(id);


--
-- Name: cash_sessions cash_sessions_closed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_closed_by_user_id_fkey FOREIGN KEY (closed_by_user_id) REFERENCES public.users(id);


--
-- Name: cash_sessions cash_sessions_opened_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_opened_by_user_id_fkey FOREIGN KEY (opened_by_user_id) REFERENCES public.users(id);


--
-- Name: cash_sessions cash_sessions_variance_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_sessions
    ADD CONSTRAINT cash_sessions_variance_document_id_fkey FOREIGN KEY (variance_document_id) REFERENCES public.documents(id);


--
-- Name: catalog_import_commits catalog_import_commits_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_import_commits
    ADD CONSTRAINT catalog_import_commits_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: catalog_pack_versions catalog_pack_versions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_pack_versions
    ADD CONSTRAINT catalog_pack_versions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: catalog_pack_versions catalog_pack_versions_superseded_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_pack_versions
    ADD CONSTRAINT catalog_pack_versions_superseded_by_id_fkey FOREIGN KEY (superseded_by_id) REFERENCES public.catalog_pack_versions(id);


--
-- Name: catalog_pack_versions catalog_pack_versions_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_pack_versions
    ADD CONSTRAINT catalog_pack_versions_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: catalog_unit_mutations catalog_unit_mutations_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.catalog_unit_mutations
    ADD CONSTRAINT catalog_unit_mutations_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: credit_limit_overrides credit_limit_overrides_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_limit_overrides
    ADD CONSTRAINT credit_limit_overrides_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: credit_limit_overrides credit_limit_overrides_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_limit_overrides
    ADD CONSTRAINT credit_limit_overrides_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: credit_limit_overrides credit_limit_overrides_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_limit_overrides
    ADD CONSTRAINT credit_limit_overrides_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: custom_properties custom_properties_archived_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_properties
    ADD CONSTRAINT custom_properties_archived_by_user_id_fkey FOREIGN KEY (archived_by_user_id) REFERENCES public.users(id);


--
-- Name: custom_properties custom_properties_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_properties
    ADD CONSTRAINT custom_properties_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: custom_properties custom_properties_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_properties
    ADD CONSTRAINT custom_properties_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: custom_property_access custom_property_access_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_access
    ADD CONSTRAINT custom_property_access_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.custom_properties(id) ON DELETE CASCADE;


--
-- Name: custom_property_access custom_property_access_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_access
    ADD CONSTRAINT custom_property_access_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: custom_property_links custom_property_links_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_links
    ADD CONSTRAINT custom_property_links_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: custom_property_links custom_property_links_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_links
    ADD CONSTRAINT custom_property_links_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.custom_properties(id) ON DELETE CASCADE;


--
-- Name: custom_property_values custom_property_values_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_values
    ADD CONSTRAINT custom_property_values_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.custom_properties(id) ON DELETE CASCADE;


--
-- Name: custom_property_values custom_property_values_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_property_values
    ADD CONSTRAINT custom_property_values_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: customer_groups customer_groups_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_groups
    ADD CONSTRAINT customer_groups_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: customer_groups customer_groups_price_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customer_groups
    ADD CONSTRAINT customer_groups_price_group_id_fkey FOREIGN KEY (price_group_id) REFERENCES public.price_groups(id) ON DELETE SET NULL;


--
-- Name: database_view_sets database_view_sets_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_view_sets
    ADD CONSTRAINT database_view_sets_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: database_view_sets database_view_sets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_view_sets
    ADD CONSTRAINT database_view_sets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: device_identifier_corrections device_identifier_corrections_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifier_corrections
    ADD CONSTRAINT device_identifier_corrections_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: device_identifier_corrections device_identifier_corrections_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifier_corrections
    ADD CONSTRAINT device_identifier_corrections_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: device_identifier_corrections device_identifier_corrections_identifier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifier_corrections
    ADD CONSTRAINT device_identifier_corrections_identifier_id_fkey FOREIGN KEY (identifier_id) REFERENCES public.device_identifiers(id);


--
-- Name: device_identifiers device_identifiers_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_identifiers
    ADD CONSTRAINT device_identifiers_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: device_warranties device_warranties_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_warranties
    ADD CONSTRAINT device_warranties_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: device_warranties device_warranties_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_warranties
    ADD CONSTRAINT device_warranties_policy_id_fkey FOREIGN KEY (policy_id) REFERENCES public.warranty_policies(id);


--
-- Name: device_warranties device_warranties_sale_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_warranties
    ADD CONSTRAINT device_warranties_sale_document_id_fkey FOREIGN KEY (sale_document_id) REFERENCES public.documents(id);


--
-- Name: devices devices_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: devices devices_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: document_artifact_requests document_artifact_requests_business_id_document_id_artifac_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_artifact_requests
    ADD CONSTRAINT document_artifact_requests_business_id_document_id_artifac_fkey FOREIGN KEY (business_id, document_id, artifact_id) REFERENCES public.document_artifacts(business_id, document_id, id);


--
-- Name: document_corrections document_corrections_corrected_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_corrections
    ADD CONSTRAINT document_corrections_corrected_by_user_id_fkey FOREIGN KEY (corrected_by_user_id) REFERENCES public.users(id);


--
-- Name: document_corrections document_corrections_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_corrections
    ADD CONSTRAINT document_corrections_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_deliveries document_deliveries_business_id_document_id_artifact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_deliveries
    ADD CONSTRAINT document_deliveries_business_id_document_id_artifact_id_fkey FOREIGN KEY (business_id, document_id, artifact_id) REFERENCES public.document_artifacts(business_id, document_id, id);


--
-- Name: document_delivery_attempts document_delivery_attempts_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_attempts
    ADD CONSTRAINT document_delivery_attempts_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.document_deliveries(id);


--
-- Name: document_delivery_confirmations document_delivery_confirmatio_business_id_document_id_deli_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_confirmations
    ADD CONSTRAINT document_delivery_confirmatio_business_id_document_id_deli_fkey FOREIGN KEY (business_id, document_id, delivery_id) REFERENCES public.document_deliveries(business_id, document_id, id);


--
-- Name: document_delivery_deadletters document_delivery_deadletters_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_deadletters
    ADD CONSTRAINT document_delivery_deadletters_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES public.document_delivery_attempts(id);


--
-- Name: document_delivery_deadletters document_delivery_deadletters_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_deadletters
    ADD CONSTRAINT document_delivery_deadletters_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.document_deliveries(id);


--
-- Name: document_delivery_events document_delivery_events_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_events
    ADD CONSTRAINT document_delivery_events_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.document_deliveries(id);


--
-- Name: document_delivery_retry_requests document_delivery_retry_requests_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_delivery_retry_requests
    ADD CONSTRAINT document_delivery_retry_requests_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.document_deliveries(id);


--
-- Name: document_event_outbox document_event_outbox_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_event_outbox
    ADD CONSTRAINT document_event_outbox_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document_render_snapshots(document_id);


--
-- Name: document_issue_presentations document_issue_presentations_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_presentations
    ADD CONSTRAINT document_issue_presentations_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_issue_sale_channels document_issue_sale_channels_channel_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_sale_channels
    ADD CONSTRAINT document_issue_sale_channels_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES public.sales_channels(id);


--
-- Name: document_issue_sale_channels document_issue_sale_channels_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_sale_channels
    ADD CONSTRAINT document_issue_sale_channels_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_issue_service_facts document_issue_service_facts_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_service_facts
    ADD CONSTRAINT document_issue_service_facts_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_issue_snapshots document_issue_snapshots_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_issue_snapshots
    ADD CONSTRAINT document_issue_snapshots_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_lines document_lines_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id);


--
-- Name: document_lines document_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: document_lines document_lines_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: document_lines document_lines_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id);


--
-- Name: document_lines document_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lines
    ADD CONSTRAINT document_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: document_lot_allocations document_lot_allocations_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lot_allocations
    ADD CONSTRAINT document_lot_allocations_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: document_lot_allocations document_lot_allocations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lot_allocations
    ADD CONSTRAINT document_lot_allocations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: document_lot_allocations document_lot_allocations_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lot_allocations
    ADD CONSTRAINT document_lot_allocations_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id);


--
-- Name: document_lot_allocations document_lot_allocations_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_lot_allocations
    ADD CONSTRAINT document_lot_allocations_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_payment_terms_overrides
    ADD CONSTRAINT document_payment_terms_overrides_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: document_payment_terms_overrides document_payment_terms_overrides_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_payment_terms_overrides
    ADD CONSTRAINT document_payment_terms_overrides_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: document_render_revisions document_render_revisions_correction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_revisions
    ADD CONSTRAINT document_render_revisions_correction_id_fkey FOREIGN KEY (correction_id) REFERENCES public.document_corrections(id);


--
-- Name: document_render_revisions document_render_revisions_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_revisions
    ADD CONSTRAINT document_render_revisions_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document_render_snapshots(document_id);


--
-- Name: document_render_snapshots document_render_snapshots_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_render_snapshots
    ADD CONSTRAINT document_render_snapshots_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.document_issue_snapshots(document_id);


--
-- Name: documents documents_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: documents documents_linked_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_linked_document_id_fkey FOREIGN KEY (linked_document_id) REFERENCES public.documents(id);


--
-- Name: documents documents_originating_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_originating_document_id_fkey FOREIGN KEY (originating_document_id) REFERENCES public.documents(id);


--
-- Name: documents documents_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: documents documents_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.accounting_periods(id);


--
-- Name: documents documents_posted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_posted_by_user_id_fkey FOREIGN KEY (posted_by_user_id) REFERENCES public.users(id);


--
-- Name: documents documents_reversed_by_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_reversed_by_document_id_fkey FOREIGN KEY (reversed_by_document_id) REFERENCES public.documents(id);


--
-- Name: expense_categories expense_categories_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id);


--
-- Name: expense_categories expense_categories_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: expense_categories expense_categories_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: expense_document_categories expense_document_categories_account_id_snapshot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_document_categories
    ADD CONSTRAINT expense_document_categories_account_id_snapshot_fkey FOREIGN KEY (account_id_snapshot) REFERENCES public.accounts(id);


--
-- Name: expense_document_categories expense_document_categories_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_document_categories
    ADD CONSTRAINT expense_document_categories_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.expense_categories(id);


--
-- Name: expense_document_categories expense_document_categories_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_document_categories
    ADD CONSTRAINT expense_document_categories_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: fulfillment_events fulfillment_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_events
    ADD CONSTRAINT fulfillment_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: fulfillment_events fulfillment_events_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_events
    ADD CONSTRAINT fulfillment_events_fulfillment_id_fkey FOREIGN KEY (fulfillment_id) REFERENCES public.fulfillment_records(id) ON DELETE CASCADE;


--
-- Name: fulfillment_record_lines fulfillment_record_lines_document_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_record_lines
    ADD CONSTRAINT fulfillment_record_lines_document_line_id_fkey FOREIGN KEY (document_line_id) REFERENCES public.document_lines(id);


--
-- Name: fulfillment_record_lines fulfillment_record_lines_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_record_lines
    ADD CONSTRAINT fulfillment_record_lines_fulfillment_id_fkey FOREIGN KEY (fulfillment_id) REFERENCES public.fulfillment_records(id) ON DELETE CASCADE;


--
-- Name: fulfillment_records fulfillment_records_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_records
    ADD CONSTRAINT fulfillment_records_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: fulfillment_records fulfillment_records_sale_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_records
    ADD CONSTRAINT fulfillment_records_sale_document_id_fkey FOREIGN KEY (sale_document_id) REFERENCES public.documents(id);


--
-- Name: fulfillment_records fulfillment_records_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_records
    ADD CONSTRAINT fulfillment_records_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: fulfillment_transition_idempotency fulfillment_transition_idempotency_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_transition_idempotency
    ADD CONSTRAINT fulfillment_transition_idempotency_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: fulfillment_transition_idempotency fulfillment_transition_idempotency_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fulfillment_transition_idempotency
    ADD CONSTRAINT fulfillment_transition_idempotency_fulfillment_id_fkey FOREIGN KEY (fulfillment_id) REFERENCES public.fulfillment_records(id);


--
-- Name: idempotency_keys idempotency_keys_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: idempotency_keys idempotency_keys_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: idempotency_keys idempotency_keys_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: inventory_adjustment_lines inventory_adjustment_lines_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustment_lines
    ADD CONSTRAINT inventory_adjustment_lines_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES public.inventory_adjustments(id) ON DELETE CASCADE;


--
-- Name: inventory_adjustment_lines inventory_adjustment_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustment_lines
    ADD CONSTRAINT inventory_adjustment_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: inventory_adjustment_lines inventory_adjustment_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustment_lines
    ADD CONSTRAINT inventory_adjustment_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: inventory_adjustments inventory_adjustments_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_adjustments inventory_adjustments_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: inventory_adjustments inventory_adjustments_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: inventory_adjustments inventory_adjustments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: inventory_adjustments inventory_adjustments_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_adjustments
    ADD CONSTRAINT inventory_adjustments_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.accounting_periods(id);


--
-- Name: inventory_locations inventory_locations_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_locations inventory_locations_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_locations
    ADD CONSTRAINT inventory_locations_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_lot_attributions inventory_lot_attributions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_attributions
    ADD CONSTRAINT inventory_lot_attributions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_lot_attributions inventory_lot_attributions_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_attributions
    ADD CONSTRAINT inventory_lot_attributions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: inventory_lot_attributions inventory_lot_attributions_to_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_attributions
    ADD CONSTRAINT inventory_lot_attributions_to_lot_id_fkey FOREIGN KEY (to_lot_id) REFERENCES public.inventory_lots(id);


--
-- Name: inventory_lot_attributions inventory_lot_attributions_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_attributions
    ADD CONSTRAINT inventory_lot_attributions_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: inventory_lot_events inventory_lot_events_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_lot_events inventory_lot_events_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: inventory_lot_events inventory_lot_events_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: inventory_lot_events inventory_lot_events_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.inventory_lots(id);


--
-- Name: inventory_lot_events inventory_lot_events_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.inventory_transfers(id) ON DELETE SET NULL;


--
-- Name: inventory_lot_events inventory_lot_events_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lot_events
    ADD CONSTRAINT inventory_lot_events_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: inventory_lots inventory_lots_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_lots inventory_lots_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.parties(id);


--
-- Name: inventory_lots inventory_lots_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_lots
    ADD CONSTRAINT inventory_lots_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: inventory_transfer_actions inventory_transfer_actions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_actions
    ADD CONSTRAINT inventory_transfer_actions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: inventory_transfer_actions inventory_transfer_actions_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_actions
    ADD CONSTRAINT inventory_transfer_actions_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.inventory_transfers(id) ON DELETE CASCADE;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: inventory_transfer_lines inventory_transfer_lines_transfer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.inventory_transfers(id) ON DELETE CASCADE;


--
-- Name: inventory_transfer_lines inventory_transfer_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfer_lines
    ADD CONSTRAINT inventory_transfer_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: inventory_transfers inventory_transfers_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: inventory_transfers inventory_transfers_dest_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_dest_location_id_fkey FOREIGN KEY (dest_location_id) REFERENCES public.inventory_locations(id);


--
-- Name: inventory_transfers inventory_transfers_source_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_transfers
    ADD CONSTRAINT inventory_transfers_source_location_id_fkey FOREIGN KEY (source_location_id) REFERENCES public.inventory_locations(id);


--
-- Name: invoice_drafts invoice_drafts_consumed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_consumed_by_user_id_fkey FOREIGN KEY (consumed_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_drafts invoice_drafts_consumed_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_consumed_document_id_fkey FOREIGN KEY (consumed_document_id) REFERENCES public.documents(id);


--
-- Name: invoice_drafts invoice_drafts_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_drafts invoice_drafts_discarded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_discarded_by_user_id_fkey FOREIGN KEY (discarded_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_drafts invoice_drafts_party_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_party_fk FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: invoice_drafts invoice_drafts_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_drafts
    ADD CONSTRAINT invoice_drafts_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.document_deliveries(id);


--
-- Name: invoice_payment_reminders invoice_payment_reminders_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payment_reminders
    ADD CONSTRAINT invoice_payment_reminders_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: invoice_share_links invoice_share_links_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: invoice_share_links invoice_share_links_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: invoice_share_links invoice_share_links_revoked_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_share_links
    ADD CONSTRAINT invoice_share_links_revoked_by_user_id_fkey FOREIGN KEY (revoked_by_user_id) REFERENCES public.users(id);


--
-- Name: journal_lines journal_lines_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id);


--
-- Name: journal_lines journal_lines_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: journal_lines journal_lines_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: journals journals_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: journals journals_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.accounting_periods(id);


--
-- Name: journals journals_posted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_posted_by_user_id_fkey FOREIGN KEY (posted_by_user_id) REFERENCES public.users(id);


--
-- Name: journals journals_reversal_of_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.journals
    ADD CONSTRAINT journals_reversal_of_journal_id_fkey FOREIGN KEY (reversal_of_journal_id) REFERENCES public.journals(id);


--
-- Name: kitchen_ticket_lines kitchen_ticket_lines_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_ticket_lines
    ADD CONSTRAINT kitchen_ticket_lines_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.kitchen_tickets(id);


--
-- Name: kitchen_tickets kitchen_tickets_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: kitchen_tickets kitchen_tickets_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: kitchen_tickets kitchen_tickets_done_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_done_by_user_id_fkey FOREIGN KEY (done_by_user_id) REFERENCES public.users(id);


--
-- Name: kitchen_tickets kitchen_tickets_held_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_held_cart_id_fkey FOREIGN KEY (held_cart_id) REFERENCES public.pos_held_carts(id);


--
-- Name: kitchen_tickets kitchen_tickets_ready_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kitchen_tickets
    ADD CONSTRAINT kitchen_tickets_ready_by_user_id_fkey FOREIGN KEY (ready_by_user_id) REFERENCES public.users(id);


--
-- Name: label_printer_rolls label_printer_rolls_printer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.label_printer_rolls
    ADD CONSTRAINT label_printer_rolls_printer_id_fkey FOREIGN KEY (printer_id) REFERENCES public.label_printers(id) ON DELETE CASCADE;


--
-- Name: label_printers label_printers_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.label_printers
    ADD CONSTRAINT label_printers_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: label_printers label_printers_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.label_printers
    ADD CONSTRAINT label_printers_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: option_choices option_choices_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_choices
    ADD CONSTRAINT option_choices_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.option_groups(id);


--
-- Name: option_choices option_choices_ingredient_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.option_choices
    ADD CONSTRAINT option_choices_ingredient_variant_id_fkey FOREIGN KEY (ingredient_variant_id) REFERENCES public.variants(id);


--
-- Name: parties parties_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: parties parties_customer_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parties
    ADD CONSTRAINT parties_customer_group_id_fkey FOREIGN KEY (customer_group_id) REFERENCES public.customer_groups(id) ON DELETE SET NULL;


--
-- Name: party_avatars party_avatars_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_avatars
    ADD CONSTRAINT party_avatars_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id) ON DELETE CASCADE;


--
-- Name: party_avatars party_avatars_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_avatars
    ADD CONSTRAINT party_avatars_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: party_import_commits party_import_commits_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_import_commits
    ADD CONSTRAINT party_import_commits_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: party_notes party_notes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: party_notes party_notes_done_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_done_by_user_id_fkey FOREIGN KEY (done_by_user_id) REFERENCES public.users(id);


--
-- Name: party_notes party_notes_edited_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_edited_by_user_id_fkey FOREIGN KEY (edited_by_user_id) REFERENCES public.users(id);


--
-- Name: party_notes party_notes_party_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_party_fk FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: party_notes party_notes_removed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.party_notes
    ADD CONSTRAINT party_notes_removed_by_user_id_fkey FOREIGN KEY (removed_by_user_id) REFERENCES public.users(id);


--
-- Name: pos_held_carts pos_held_carts_consumed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_consumed_by_user_id_fkey FOREIGN KEY (consumed_by_user_id) REFERENCES public.users(id);


--
-- Name: pos_held_carts pos_held_carts_consumed_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_consumed_document_id_fkey FOREIGN KEY (consumed_document_id) REFERENCES public.documents(id);


--
-- Name: pos_held_carts pos_held_carts_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: pos_held_carts pos_held_carts_discarded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_discarded_by_user_id_fkey FOREIGN KEY (discarded_by_user_id) REFERENCES public.users(id);


--
-- Name: pos_held_carts pos_held_carts_party_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_party_fk FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: pos_held_carts pos_held_carts_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_held_carts
    ADD CONSTRAINT pos_held_carts_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: pos_quick_keys pos_quick_keys_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pos_quick_keys
    ADD CONSTRAINT pos_quick_keys_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: price_group_prices price_group_prices_price_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_group_prices
    ADD CONSTRAINT price_group_prices_price_group_id_fkey FOREIGN KEY (price_group_id) REFERENCES public.price_groups(id) ON DELETE CASCADE;


--
-- Name: price_group_prices price_group_prices_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_group_prices
    ADD CONSTRAINT price_group_prices_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: price_group_prices price_group_prices_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_group_prices
    ADD CONSTRAINT price_group_prices_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id) ON DELETE CASCADE;


--
-- Name: price_groups price_groups_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.price_groups
    ADD CONSTRAINT price_groups_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: product_images product_images_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: product_images product_images_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id) ON DELETE CASCADE;


--
-- Name: product_option_groups product_option_groups_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.option_groups(id);


--
-- Name: product_option_groups product_option_groups_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id);


--
-- Name: product_trims product_trims_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_trims
    ADD CONSTRAINT product_trims_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON DELETE SET NULL;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.catalog_categories(id);


--
-- Name: products products_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: promotion_category_eligibilities promotion_category_eligibilities_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_category_eligibilities
    ADD CONSTRAINT promotion_category_eligibilities_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.catalog_categories(id);


--
-- Name: promotion_category_eligibilities promotion_category_eligibilities_promotion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_category_eligibilities
    ADD CONSTRAINT promotion_category_eligibilities_promotion_id_fkey FOREIGN KEY (promotion_id) REFERENCES public.promotions(id) ON DELETE CASCADE;


--
-- Name: promotion_customer_group_eligibilities promotion_customer_group_eligibilities_customer_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_customer_group_eligibilities
    ADD CONSTRAINT promotion_customer_group_eligibilities_customer_group_id_fkey FOREIGN KEY (customer_group_id) REFERENCES public.customer_groups(id);


--
-- Name: promotion_customer_group_eligibilities promotion_customer_group_eligibilities_promotion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_customer_group_eligibilities
    ADD CONSTRAINT promotion_customer_group_eligibilities_promotion_id_fkey FOREIGN KEY (promotion_id) REFERENCES public.promotions(id) ON DELETE CASCADE;


--
-- Name: promotion_item_eligibilities promotion_item_eligibilities_promotion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotion_item_eligibilities
    ADD CONSTRAINT promotion_item_eligibilities_promotion_id_fkey FOREIGN KEY (promotion_id) REFERENCES public.promotions(id) ON DELETE CASCADE;


--
-- Name: promotions promotions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.promotions
    ADD CONSTRAINT promotions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: purchase_order_lines purchase_order_lines_base_unit_id_snapshot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_base_unit_id_snapshot_fkey FOREIGN KEY (base_unit_id_snapshot) REFERENCES public.catalog_base_units(id);


--
-- Name: purchase_order_lines purchase_order_lines_pack_version_id_snapshot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_pack_version_id_snapshot_fkey FOREIGN KEY (pack_version_id_snapshot) REFERENCES public.catalog_pack_versions(id);


--
-- Name: purchase_order_lines purchase_order_lines_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: purchase_order_lines purchase_order_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: purchase_order_receipt_lines purchase_order_receipt_lines_purchase_order_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipt_lines
    ADD CONSTRAINT purchase_order_receipt_lines_purchase_order_line_id_fkey FOREIGN KEY (purchase_order_line_id) REFERENCES public.purchase_order_lines(id);


--
-- Name: purchase_order_receipt_lines purchase_order_receipt_lines_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipt_lines
    ADD CONSTRAINT purchase_order_receipt_lines_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.purchase_order_receipts(id);


--
-- Name: purchase_order_receipts purchase_order_receipts_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: purchase_order_receipts purchase_order_receipts_purchase_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_purchase_document_id_fkey FOREIGN KEY (purchase_document_id) REFERENCES public.documents(id);


--
-- Name: purchase_order_receipts purchase_order_receipts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_receipts
    ADD CONSTRAINT purchase_order_receipts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: purchase_orders purchase_orders_cancelled_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_cancelled_by_user_id_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_confirmed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_confirmed_by_user_id_fkey FOREIGN KEY (confirmed_by_user_id) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.parties(id);


--
-- Name: quote_approval_receipts quote_approval_receipts_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: quote_approval_receipts quote_approval_receipts_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.quote_resource_grants(id);


--
-- Name: quote_approval_receipts quote_approval_receipts_revision_id_business_id_work_item__fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_approval_receipts
    ADD CONSTRAINT quote_approval_receipts_revision_id_business_id_work_item__fkey FOREIGN KEY (revision_id, business_id, work_item_id, snapshot_hash) REFERENCES public.quote_revisions(id, business_id, work_item_id, snapshot_hash);


--
-- Name: quote_decline_receipts quote_decline_receipts_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_decline_receipts
    ADD CONSTRAINT quote_decline_receipts_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.quote_resource_grants(id);


--
-- Name: quote_decline_receipts quote_decline_receipts_revision_id_business_id_work_item_i_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_decline_receipts
    ADD CONSTRAINT quote_decline_receipts_revision_id_business_id_work_item_i_fkey FOREIGN KEY (revision_id, business_id, work_item_id, snapshot_hash) REFERENCES public.quote_revisions(id, business_id, work_item_id, snapshot_hash);


--
-- Name: quote_decline_receipts quote_decline_receipts_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_decline_receipts
    ADD CONSTRAINT quote_decline_receipts_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id);


--
-- Name: quote_mutation_requests quote_mutation_requests_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_mutation_requests
    ADD CONSTRAINT quote_mutation_requests_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id);


--
-- Name: quote_resource_grants quote_resource_grants_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_resource_grants
    ADD CONSTRAINT quote_resource_grants_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: quote_resource_grants quote_resource_grants_revision_id_business_id_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_resource_grants
    ADD CONSTRAINT quote_resource_grants_revision_id_business_id_work_item_id_fkey FOREIGN KEY (revision_id, business_id, work_item_id, snapshot_hash) REFERENCES public.quote_revisions(id, business_id, work_item_id, snapshot_hash);


--
-- Name: quote_revisions quote_revisions_issued_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_revisions
    ADD CONSTRAINT quote_revisions_issued_by_user_id_fkey FOREIGN KEY (issued_by_user_id) REFERENCES public.users(id);


--
-- Name: quote_revisions quote_revisions_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quote_revisions
    ADD CONSTRAINT quote_revisions_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id);


--
-- Name: recipe_lines recipe_lines_ingredient_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_lines
    ADD CONSTRAINT recipe_lines_ingredient_variant_id_fkey FOREIGN KEY (ingredient_variant_id) REFERENCES public.variants(id);


--
-- Name: recipe_lines recipe_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_lines
    ADD CONSTRAINT recipe_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: recorded_settlements recorded_settlements_cash_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recorded_settlements
    ADD CONSTRAINT recorded_settlements_cash_session_id_fkey FOREIGN KEY (cash_session_id) REFERENCES public.cash_sessions(id);


--
-- Name: recorded_settlements recorded_settlements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recorded_settlements
    ADD CONSTRAINT recorded_settlements_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: recorded_settlements recorded_settlements_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recorded_settlements
    ADD CONSTRAINT recorded_settlements_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: sale_credit_note_commands sale_credit_note_commands_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_note_commands
    ADD CONSTRAINT sale_credit_note_commands_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: sale_credit_note_commands sale_credit_note_commands_credit_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_note_commands
    ADD CONSTRAINT sale_credit_note_commands_credit_note_id_fkey FOREIGN KEY (credit_note_id) REFERENCES public.sale_credit_notes(id);


--
-- Name: sale_credit_note_lines sale_credit_note_lines_credit_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_note_lines
    ADD CONSTRAINT sale_credit_note_lines_credit_note_id_fkey FOREIGN KEY (credit_note_id) REFERENCES public.sale_credit_notes(id);


--
-- Name: sale_credit_notes sale_credit_notes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: sale_credit_notes sale_credit_notes_issued_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_issued_document_id_fkey FOREIGN KEY (issued_document_id) REFERENCES public.documents(id);


--
-- Name: sale_credit_notes sale_credit_notes_original_sale_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_original_sale_id_fkey FOREIGN KEY (original_sale_id) REFERENCES public.documents(id);


--
-- Name: sale_credit_notes sale_credit_notes_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: sale_credit_notes sale_credit_notes_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_credit_notes
    ADD CONSTRAINT sale_credit_notes_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.accounting_periods(id);


--
-- Name: sales_channels sales_channels_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_channels
    ADD CONSTRAINT sales_channels_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.parties(id);


--
-- Name: sales_order_reservations sales_order_reservations_consumed_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_consumed_fulfillment_id_fkey FOREIGN KEY (consumed_fulfillment_id) REFERENCES public.sales_work_fulfillments(id);


--
-- Name: sales_order_reservations sales_order_reservations_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_order_reservations sales_order_reservations_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: sales_order_reservations sales_order_reservations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: sales_order_reservations sales_order_reservations_released_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_released_by_user_id_fkey FOREIGN KEY (released_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_order_reservations sales_order_reservations_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: sales_order_reservations sales_order_reservations_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id);


--
-- Name: sales_order_reservations sales_order_reservations_work_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_reservations
    ADD CONSTRAINT sales_order_reservations_work_line_id_fkey FOREIGN KEY (work_line_id) REFERENCES public.sales_work_lines(id);


--
-- Name: sales_work_fulfillment_lines sales_work_fulfillment_lines_fulfillment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillment_lines
    ADD CONSTRAINT sales_work_fulfillment_lines_fulfillment_id_fkey FOREIGN KEY (fulfillment_id) REFERENCES public.sales_work_fulfillments(id);


--
-- Name: sales_work_fulfillment_lines sales_work_fulfillment_lines_work_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillment_lines
    ADD CONSTRAINT sales_work_fulfillment_lines_work_line_id_fkey FOREIGN KEY (work_line_id) REFERENCES public.sales_work_lines(id);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_sale_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_sale_document_id_fkey FOREIGN KEY (sale_document_id) REFERENCES public.documents(id);


--
-- Name: sales_work_fulfillments sales_work_fulfillments_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_fulfillments
    ADD CONSTRAINT sales_work_fulfillments_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id);


--
-- Name: sales_work_items sales_work_items_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_work_items sales_work_items_cancelled_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_cancelled_by_user_id_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_work_items sales_work_items_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_work_items sales_work_items_issued_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_issued_by_user_id_fkey FOREIGN KEY (issued_by_user_id) REFERENCES public.users(id);


--
-- Name: sales_work_items sales_work_items_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: sales_work_items sales_work_items_quote_revision_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_quote_revision_id_fkey FOREIGN KEY (quote_revision_id) REFERENCES public.quote_revisions(id);


--
-- Name: sales_work_items sales_work_items_warranty_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_items
    ADD CONSTRAINT sales_work_items_warranty_policy_id_fkey FOREIGN KEY (warranty_policy_id) REFERENCES public.warranty_policies(id);


--
-- Name: sales_work_lines sales_work_lines_base_unit_id_snapshot_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_base_unit_id_snapshot_fkey FOREIGN KEY (base_unit_id_snapshot) REFERENCES public.catalog_base_units(id);


--
-- Name: sales_work_lines sales_work_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: sales_work_lines sales_work_lines_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id);


--
-- Name: sales_work_lines sales_work_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: sales_work_lines sales_work_lines_work_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_work_lines
    ADD CONSTRAINT sales_work_lines_work_item_id_fkey FOREIGN KEY (work_item_id) REFERENCES public.sales_work_items(id) ON DELETE CASCADE;


--
-- Name: services services_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: shop_settings shop_settings_current_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_settings
    ADD CONSTRAINT shop_settings_current_location_id_fkey FOREIGN KEY (current_location_id) REFERENCES public.inventory_locations(id);


--
-- Name: shop_settings shop_settings_current_logo_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_settings
    ADD CONSTRAINT shop_settings_current_logo_asset_id_fkey FOREIGN KEY (current_logo_asset_id) REFERENCES public.business_logo_assets(id);


--
-- Name: shop_settings shop_settings_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_settings
    ADD CONSTRAINT shop_settings_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: staff_permission_overrides staff_permission_overrides_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_permission_overrides
    ADD CONSTRAINT staff_permission_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: staff_permission_overrides staff_permission_overrides_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_permission_overrides
    ADD CONSTRAINT staff_permission_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: stock_cost_events stock_cost_events_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: stock_cost_events stock_cost_events_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: stock_cost_events stock_cost_events_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: stock_cost_events stock_cost_events_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: stock_cost_events stock_cost_events_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: stock_cost_events stock_cost_events_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_cost_events
    ADD CONSTRAINT stock_cost_events_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: stocktake_count_lines stocktake_count_lines_counted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_count_lines
    ADD CONSTRAINT stocktake_count_lines_counted_by_user_id_fkey FOREIGN KEY (counted_by_user_id) REFERENCES public.users(id);


--
-- Name: stocktake_count_lines stocktake_count_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_count_lines
    ADD CONSTRAINT stocktake_count_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: stocktake_count_lines stocktake_count_lines_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_count_lines
    ADD CONSTRAINT stocktake_count_lines_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.stocktake_sessions(id) ON DELETE CASCADE;


--
-- Name: stocktake_count_lines stocktake_count_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_count_lines
    ADD CONSTRAINT stocktake_count_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: stocktake_expected_lines stocktake_expected_lines_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_expected_lines
    ADD CONSTRAINT stocktake_expected_lines_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id);


--
-- Name: stocktake_expected_lines stocktake_expected_lines_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_expected_lines
    ADD CONSTRAINT stocktake_expected_lines_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.stocktake_sessions(id) ON DELETE CASCADE;


--
-- Name: stocktake_expected_lines stocktake_expected_lines_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_expected_lines
    ADD CONSTRAINT stocktake_expected_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: stocktake_sessions stocktake_sessions_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES public.users(id);


--
-- Name: stocktake_sessions stocktake_sessions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: stocktake_sessions stocktake_sessions_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.inventory_locations(id);


--
-- Name: stocktake_sessions stocktake_sessions_posted_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_posted_document_id_fkey FOREIGN KEY (posted_document_id) REFERENCES public.documents(id);


--
-- Name: stocktake_sessions stocktake_sessions_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_sessions
    ADD CONSTRAINT stocktake_sessions_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: stocktake_surplus_costs stocktake_surplus_costs_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_surplus_costs
    ADD CONSTRAINT stocktake_surplus_costs_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.stocktake_sessions(id) ON DELETE CASCADE;


--
-- Name: stocktake_surplus_costs stocktake_surplus_costs_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktake_surplus_costs
    ADD CONSTRAINT stocktake_surplus_costs_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: subledger_entries subledger_entries_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subledger_entries
    ADD CONSTRAINT subledger_entries_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: subledger_entries subledger_entries_journal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subledger_entries
    ADD CONSTRAINT subledger_entries_journal_id_fkey FOREIGN KEY (journal_id) REFERENCES public.journals(id);


--
-- Name: subledger_entries subledger_entries_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subledger_entries
    ADD CONSTRAINT subledger_entries_party_id_fkey FOREIGN KEY (party_id) REFERENCES public.parties(id);


--
-- Name: transaction_date_cursor transaction_date_cursor_admitted_actor_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.transaction_date_cursor
    ADD CONSTRAINT transaction_date_cursor_admitted_actor_fkey FOREIGN KEY (admitted_actor) REFERENCES public.users(id);


--
-- Name: user_avatars user_avatars_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_avatars
    ADD CONSTRAINT user_avatars_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_notification_preferences user_notification_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notification_preferences
    ADD CONSTRAINT user_notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_onboarding_marks user_onboarding_marks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_onboarding_marks
    ADD CONSTRAINT user_onboarding_marks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_two_factor user_two_factor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_two_factor
    ADD CONSTRAINT user_two_factor_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: variant_lot_settings variant_lot_settings_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_lot_settings
    ADD CONSTRAINT variant_lot_settings_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: variant_lot_settings variant_lot_settings_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_lot_settings
    ADD CONSTRAINT variant_lot_settings_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id);


--
-- Name: variant_reorder_policies variant_reorder_policies_preferred_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_reorder_policies
    ADD CONSTRAINT variant_reorder_policies_preferred_supplier_id_fkey FOREIGN KEY (preferred_supplier_id) REFERENCES public.parties(id);


--
-- Name: variant_reorder_policies variant_reorder_policies_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_reorder_policies
    ADD CONSTRAINT variant_reorder_policies_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: variant_reorder_policies variant_reorder_policies_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variant_reorder_policies
    ADD CONSTRAINT variant_reorder_policies_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.variants(id) ON DELETE CASCADE;


--
-- Name: variants variants_base_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variants
    ADD CONSTRAINT variants_base_unit_id_fkey FOREIGN KEY (base_unit_id) REFERENCES public.catalog_base_units(id);


--
-- Name: variants variants_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variants
    ADD CONSTRAINT variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id);


--
-- Name: variants variants_trim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.variants
    ADD CONSTRAINT variants_trim_id_fkey FOREIGN KEY (trim_id) REFERENCES public.product_trims(id) ON DELETE SET NULL;


--
-- Name: warranty_claim_events warranty_claim_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claim_events
    ADD CONSTRAINT warranty_claim_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: warranty_claim_events warranty_claim_events_claim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claim_events
    ADD CONSTRAINT warranty_claim_events_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES public.warranty_claims(id) ON DELETE CASCADE;


--
-- Name: warranty_claims warranty_claims_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claims
    ADD CONSTRAINT warranty_claims_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: warranty_claims warranty_claims_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claims
    ADD CONSTRAINT warranty_claims_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id);


--
-- Name: warranty_claims warranty_claims_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claims
    ADD CONSTRAINT warranty_claims_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: warranty_claims warranty_claims_warranty_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_claims
    ADD CONSTRAINT warranty_claims_warranty_id_fkey FOREIGN KEY (warranty_id) REFERENCES public.device_warranties(id);


--
-- Name: warranty_policies warranty_policies_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.warranty_policies
    ADD CONSTRAINT warranty_policies_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- PostgreSQL database dump complete
--


