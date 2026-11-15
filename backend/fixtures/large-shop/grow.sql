-- Grows a large fictional shop for the speed checks (docs/development.md,
-- "Speed checks"). It defines temporary routines; the caller then runs, on
-- the same connection and outside a transaction:
--
--     CALL pg_temp.large_shop_grow('{"stock": "<document id>", ...}', 1.0);
--
-- The first argument names eight model documents the caller posted through
-- the product on one early date, using the rows of base.sql:
--
--   stock       purchase of the item `large-item`
--   phone_sold  purchase of one phone (`large-model`) that `phone_sale` sells
--   phones      purchase of phones that stay in stock
--   paid        sale of `large-item`, paid at once
--   owed        sale of `large-item` on account, still unpaid
--   settled     sale of `large-item` on account, paid in full by `receipt`
--   receipt     the customer payment that settles `settled`
--   phone_sale  sale of the phone bought by `phone_sold`
--
-- Every copy is the model's own rows with new ids, so a copy has exactly the
-- shape the product writes and stays balanced. Only the item, the phone
-- model, the customer or supplier, the number and the time differ. Copies
-- are spread over the days from the models' date to today, one admitted
-- date per transaction, so the product's own triggers accept every row.
--
-- The second argument scales the size; 1.0 is about three years of a busy
-- shop: 5,000 items, 3,000 customers, 20,000 phones, 50,000 sales.

-- The copying runs longer than the API's own statement limit; the caller
-- closes this connection afterwards.
SET statement_timeout = 0;

CREATE FUNCTION pg_temp.large_id(old_id text, n integer) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
    SELECT md5(old_id || ':' || n)::uuid::text
$$;

CREATE FUNCTION pg_temp.large_variant(variant text, n integer, stride integer, sizes jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE variant
        WHEN 'large-item'
            THEN 'large-item-' || (1 + (n::bigint * stride) % (sizes->>'items')::bigint)
        WHEN 'large-model'
            THEN 'large-model-' || (1 + n % (sizes->>'models')::integer)
        ELSE variant
    END
$$;

CREATE FUNCTION pg_temp.large_party(party text, n integer, sizes jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE party
        WHEN 'large-customer'
            THEN 'large-customer-' || (1 + (n::bigint * 104729) % (sizes->>'customers')::bigint)
        WHEN 'large-supplier'
            THEN 'large-supplier-' || (1 + (n::bigint * 7) % (sizes->>'suppliers')::bigint)
        ELSE party
    END
$$;

-- Copies one model document, with everything posted under it, once for each
-- n from lo to hi. `stride` picks the item of copy n; `number_from + n` is
-- its document number.
CREATE FUNCTION pg_temp.large_copy(
    model text, lo integer, hi integer, on_day date, stride integer,
    number_from bigint, sizes jsonb
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF hi < lo THEN
        RETURN;
    END IF;

    -- The phones this document received, then their numbers.
    INSERT INTO devices
    SELECT copy.*
      FROM devices d, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::devices, to_jsonb(d) || jsonb_build_object(
               'id', pg_temp.large_id(d.id, n),
               'variant_id', pg_temp.large_variant(d.variant_id, n, stride, sizes))) AS copy
     WHERE d.id IN (SELECT e.device_id FROM stock_cost_events e
                     WHERE e.document_id = model AND e.event_kind = 'receipt'
                       AND e.device_id IS NOT NULL);
    INSERT INTO device_identifiers
    SELECT copy.*
      FROM device_identifiers i
      JOIN large_identifier_places r ON r.id = i.id,
           generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::device_identifiers, to_jsonb(i) || jsonb_build_object(
               'id', pg_temp.large_id(i.id, n),
               'device_id', pg_temp.large_id(i.device_id, n),
               'value', '35' || lpad((n::bigint * 1000 + r.place)::text, 13, '0'))) AS copy
     WHERE i.device_id IN (SELECT e.device_id FROM stock_cost_events e
                            WHERE e.document_id = model AND e.event_kind = 'receipt'
                              AND e.device_id IS NOT NULL);

    INSERT INTO documents
    SELECT copy.*
      FROM documents d, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::documents, to_jsonb(d) || jsonb_build_object(
               'id', pg_temp.large_id(d.id, n),
               'doc_number', regexp_replace(d.doc_number, '[0-9]+$', '')
                   || lpad((number_from + n)::text,
                           length(substring(d.doc_number FROM '[0-9]+$')), '0'),
               'party_id', pg_temp.large_party(d.party_id, n, sizes),
               'posted_at', pg_temp.large_time(on_day, n),
               'created_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE d.id = model;

    INSERT INTO document_lines
    SELECT copy.*
      FROM document_lines l, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::document_lines, to_jsonb(l) || jsonb_build_object(
               'id', pg_temp.large_id(l.id, n),
               'document_id', pg_temp.large_id(l.document_id, n),
               'variant_id', pg_temp.large_variant(l.variant_id, n, stride, sizes),
               'device_id', pg_temp.large_id(l.device_id, n))) AS copy
     WHERE l.document_id = model;

    INSERT INTO journals
    SELECT copy.*
      FROM journals j, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::journals, to_jsonb(j) || jsonb_build_object(
               'id', pg_temp.large_id(j.id, n),
               'document_id', pg_temp.large_id(j.document_id, n),
               'posted_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE j.document_id = model;

    INSERT INTO journal_lines
    SELECT copy.*
      FROM journal_lines l
      JOIN journals j ON j.id = l.journal_id,
           generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::journal_lines, to_jsonb(l) || jsonb_build_object(
               'id', pg_temp.large_id(l.id, n),
               'journal_id', pg_temp.large_id(l.journal_id, n),
               'party_id', pg_temp.large_party(l.party_id, n, sizes))) AS copy
     WHERE j.document_id = model;

    INSERT INTO stock_cost_events
    SELECT copy.*
      FROM stock_cost_events e, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::stock_cost_events, to_jsonb(e) || jsonb_build_object(
               'id', pg_temp.large_id(e.id, n),
               'document_id', pg_temp.large_id(e.document_id, n),
               'journal_id', pg_temp.large_id(e.journal_id, n),
               'variant_id', pg_temp.large_variant(e.variant_id, n, stride, sizes),
               'device_id', pg_temp.large_id(e.device_id, n),
               'event_seq', nextval(pg_get_serial_sequence('stock_cost_events', 'event_seq')),
               'occurred_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE e.document_id = model;

    INSERT INTO subledger_entries
    SELECT copy.*
      FROM subledger_entries s, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::subledger_entries, to_jsonb(s) || jsonb_build_object(
               'id', pg_temp.large_id(s.id, n),
               'document_id', pg_temp.large_id(s.document_id, n),
               'journal_id', pg_temp.large_id(s.journal_id, n),
               'party_id', pg_temp.large_party(s.party_id, n, sizes),
               'created_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE s.document_id = model;

    INSERT INTO recorded_settlements
    SELECT copy.*
      FROM recorded_settlements s, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::recorded_settlements, to_jsonb(s) || jsonb_build_object(
               'id', pg_temp.large_id(s.id, n),
               'document_id', pg_temp.large_id(s.document_id, n),
               'created_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE s.document_id = model;

    INSERT INTO allocations
    SELECT copy.*
      FROM allocations a, generate_series(lo, hi) AS n,
           LATERAL jsonb_populate_record(NULL::allocations, to_jsonb(a) || jsonb_build_object(
               'id', pg_temp.large_id(a.id, n),
               'source_entry_id', pg_temp.large_id(a.source_entry_id, n),
               'target_entry_id', pg_temp.large_id(a.target_entry_id, n),
               'document_id', pg_temp.large_id(a.document_id, n),
               'created_at', pg_temp.large_time(on_day, n))) AS copy
     WHERE a.document_id = model;
END;
$$;

-- A time of day inside shop hours on `on_day`, never later than now.
CREATE FUNCTION pg_temp.large_time(on_day date, n integer) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
    SELECT LEAST(
        (on_day::timestamp + interval '8 hours' + ((n::bigint * 37) % 43200) * interval '1 second')
            AT TIME ZONE business_time_zone(),
        now())
$$;

CREATE PROCEDURE pg_temp.large_shop_grow(models jsonb, scale numeric)
LANGUAGE plpgsql AS $$
DECLARE
    -- One row per kind of copy: the model's key, how many copies at scale
    -- 1.0, the item stride and the document type whose numbers it takes.
    kinds CONSTANT text[] := ARRAY[
        'stock', 'phone_sold', 'phones', 'paid', 'owed', 'settled', 'receipt', 'phone_sale'];
    full_counts CONSTANT integer[] := ARRAY[5000, 5000, 7500, 30000, 10000, 5000, 5000, 5000];
    strides CONSTANT integer[] := ARRAY[1, 1, 1, 7919, 7907, 7901, 1, 1];
    counts integer[] := '{}';
    number_from bigint[] := '{}';
    taken jsonb := '{}';
    sizes jsonb;
    batches integer := GREATEST(1, LEAST(360, round(360 * scale)::integer));
    first_day date;
    today date := (clock_timestamp() AT TIME ZONE business_time_zone())::date;
    on_day date;
    actor text;
    series text;
    k integer;
    batch integer;
    lo integer;
    hi integer;
BEGIN
    FOR k IN 1..array_length(kinds, 1) LOOP
        IF NOT EXISTS (SELECT 1 FROM documents
                        WHERE id = models->>kinds[k] AND status = 'posted') THEN
            RAISE EXCEPTION 'model document % is missing or not posted', kinds[k];
        END IF;
        counts := counts || GREATEST(1, round(full_counts[k] * scale)::integer);
    END LOOP;
    -- A sale and its payment, and a phone and its sale, are copied in pairs.
    counts[7] := counts[6];
    counts[8] := counts[2];
    sizes := jsonb_build_object(
        'items', counts[1],
        'products', GREATEST(1, counts[1] / 5),
        'models', GREATEST(1, round(200 * scale)::integer),
        'customers', GREATEST(1, round(3000 * scale)::integer),
        'suppliers', GREATEST(1, round(200 * scale)::integer));

    SELECT min(transaction_date), min(posted_by_user_id) INTO first_day, actor
      FROM documents WHERE id IN (SELECT value FROM jsonb_each_text(models));
    IF (SELECT count(DISTINCT transaction_date) FROM documents
         WHERE id IN (SELECT value FROM jsonb_each_text(models))) <> 1 THEN
        RAISE EXCEPTION 'the model documents must share one date';
    END IF;

    -- Document numbers continue each series after the models.
    FOR k IN 1..array_length(kinds, 1) LOOP
        SELECT d.doc_type INTO series FROM documents d WHERE d.id = models->>kinds[k];
        number_from := number_from
            || ((SELECT last_value FROM document_number_series s WHERE s.doc_type = series)
                + COALESCE((taken->>series)::bigint, 0));
        taken := taken || jsonb_build_object(
            series, COALESCE((taken->>series)::bigint, 0) + counts[k]);
    END LOOP;

    CREATE TEMPORARY TABLE large_identifier_places AS
    SELECT id, row_number() OVER (ORDER BY id) AS place FROM device_identifiers;

    -- People and the catalog.
    INSERT INTO parties
    SELECT copy.*
      FROM parties p, generate_series(1, (sizes->>'customers')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::parties, to_jsonb(p) || jsonb_build_object(
               'id', 'large-customer-' || n,
               'display_name',
                   (ARRAY['Amina','Bilal','Dana','Faisal','Hana','Idris','Jana','Karim',
                          'Layla','Mazen','Nadia','Omar','Rania','Sami','Tala','Yousef',
                          'Zain','Huda','Tariq','Mona'])[1 + n % 20]
                   || ' ' ||
                   (ARRAY['Rahman','Haddad','Nasser','Khoury','Saleh','Mansour','Aziz',
                          'Farouk','Darwish','Sabbagh','Qasim','Hamdan','Shami','Najjar',
                          'Bakr','Issa','Jaber'])[1 + (n / 20) % 17]
                   || ' ' || n,
               'phone', '+974 5' || lpad(n::text, 7, '0'))) AS copy
     WHERE p.id = 'large-customer';
    INSERT INTO parties
    SELECT copy.*
      FROM parties p, generate_series(1, (sizes->>'suppliers')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::parties, to_jsonb(p) || jsonb_build_object(
               'id', 'large-supplier-' || n,
               'display_name',
                   (ARRAY['Gulf','Harbour','Corniche','Pearl','Dune','Oasis','Falcon','Souq'])
                       [1 + n % 8] || ' Trading ' || n,
               'phone', '+974 4' || lpad(n::text, 7, '0'))) AS copy
     WHERE p.id = 'large-supplier';

    INSERT INTO products
    SELECT copy.*
      FROM products p, generate_series(1, (sizes->>'products')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::products, to_jsonb(p) || jsonb_build_object(
               'id', 'large-product-' || n,
               'brand', (ARRAY['Northwind','Brightline','Corelink','Vantor','Lumio','Arcway',
                               'Solane','Pixen'])[1 + n % 8],
               'name', (ARRAY['Case','Cable','Charger','Screen guard','Power bank','Earbuds',
                              'Adapter','Holder','Strap','Stand'])[1 + (n / 8) % 10]
                       || ' ' || n)) AS copy
     WHERE p.id = 'large-product';
    INSERT INTO variants
    SELECT copy.*
      FROM variants v, generate_series(1, (sizes->>'items')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::variants, to_jsonb(v) || jsonb_build_object(
               'id', 'large-item-' || n,
               'product_id', 'large-product-' || (1 + (n - 1) % (sizes->>'products')::integer),
               'sku', 'LG-' || lpad(n::text, 6, '0'),
               'barcode', '629' || lpad(n::text, 10, '0'),
               'name', (ARRAY['Black','White','Blue','Green','Clear'])[1 + n % 5]
                       || ' ' || n)) AS copy
     WHERE v.id = 'large-item';

    INSERT INTO products
    SELECT copy.*
      FROM products p, generate_series(1, (sizes->>'models')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::products, to_jsonb(p) || jsonb_build_object(
               'id', 'large-phone-' || n,
               'brand', (ARRAY['Northwind','Brightline','Corelink','Vantor'])[1 + n % 4],
               'name', 'Phone ' || (ARRAY['Aria','Bolt','Crest','Delta','Edge'])[1 + (n / 4) % 5]
                       || ' ' || n)) AS copy
     WHERE p.id = 'large-phone';
    INSERT INTO variants
    SELECT copy.*
      FROM variants v, generate_series(1, (sizes->>'models')::integer) AS n,
           LATERAL jsonb_populate_record(NULL::variants, to_jsonb(v) || jsonb_build_object(
               'id', 'large-model-' || n,
               'product_id', 'large-phone-' || n,
               'sku', 'LG-P' || lpad(n::text, 5, '0'),
               'name', (ARRAY['128 GB','256 GB','512 GB'])[1 + n % 3] || ' ' || n)) AS copy
     WHERE v.id = 'large-model';
    COMMIT;

    FOR batch IN 1..batches LOOP
        on_day := first_day + (((batch - 1)::bigint * (today - first_day)) / GREATEST(batches - 1, 1))::integer;
        -- The same admission the product makes before it posts.
        UPDATE transaction_date_cursor
           SET admitted_txid = txid_current(), admitted_date = on_day,
               admitted_sequence = last_sequence + 1, admitted_source = 'explicit',
               admitted_reason = 'Large shop fixture', admitted_actor = actor,
               admitted_today = today
         WHERE singleton;
        FOR k IN 1..array_length(kinds, 1) LOOP
            IF k = 1 THEN
                -- Every item is stocked on the first day.
                CONTINUE WHEN batch > 1;
                lo := 1;
                hi := counts[k];
            ELSE
                lo := ((batch - 1)::bigint * counts[k] / batches)::integer + 1;
                hi := (batch::bigint * counts[k] / batches)::integer;
            END IF;
            PERFORM pg_temp.large_copy(
                models->>kinds[k], lo, hi, on_day, strides[k], number_from[k], sizes);
        END LOOP;
        COMMIT;
    END LOOP;

    UPDATE document_number_series s
       SET last_value = s.last_value + (taken->>s.doc_type)::bigint
     WHERE taken ? s.doc_type;
    DROP TABLE large_identifier_places;
    COMMIT;
    -- A shop this size has current planner statistics; a fresh bulk load has none.
    ANALYZE;
END;
$$;
