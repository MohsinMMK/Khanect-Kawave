-- Events for connected applications (`docs/specs/integrations.md`), taken
-- from the change log in the same transaction as the change itself.
--
-- It writes ids only, only for a shop with an address that asked for the
-- event, and never stops or changes the save: any failure is logged and
-- skipped. No document, posting, price or stock rule reads it.

-- A change an outside app made has no person. The API names the app for the
-- transaction, and the change log keeps that name.
CREATE OR REPLACE FUNCTION capture_audit_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    app TEXT := NULLIF(current_setting('kawave.app_id', true), '');
BEGIN
    IF NEW.actor_user_id IS NULL AND app IS NOT NULL THEN
        NEW.actor_snapshot := jsonb_build_object(
            'provenance', 'connected_app', 'app_id', app,
            'username', current_setting('kawave.app_name', true));
        RETURN NEW;
    END IF;
    NEW.actor_snapshot := COALESCE((SELECT jsonb_build_object(
        'provenance','recorded_at_event','user_id',u.id,'username',u.username,'role',u.role)
        FROM users u WHERE u.id=NEW.actor_user_id),
        jsonb_build_object('provenance','unavailable','user_id',NEW.actor_user_id));
    RETURN NEW;
END;
$$;

CREATE FUNCTION announce_integration_event()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    kind TEXT;
    shop TEXT;
    -- What the event is about: a product's change is one for each of its items.
    records TEXT[] := ARRAY[NEW.entity_id];
BEGIN
    kind := CASE NEW.action
        WHEN 'sale.post' THEN 'sale.created'
        WHEN 'sale_return.post' THEN 'sale.returned'
        WHEN 'reversal.post' THEN 'cancelled'
        WHEN 'customer_receipt.post' THEN 'payment.received'
        WHEN 'customer_deposit.post' THEN 'payment.received'
        WHEN 'supplier_purchase.post' THEN 'purchase.created'
        WHEN 'customer_purchase.post' THEN 'purchase.created'
        WHEN 'quote.revision.issue' THEN 'quote.issued'
        WHEN 'quote.approve' THEN 'quote.approved'
        WHEN 'quote.decline' THEN 'quote.declined'
        WHEN 'party.create' THEN 'customer.created'
        WHEN 'party.update' THEN 'customer.updated'
        WHEN 'party.archive' THEN 'customer.updated'
        WHEN 'party.restore' THEN 'customer.updated'
        WHEN 'variant.create' THEN 'item.created'
        WHEN 'variant.update' THEN 'item.updated'
        WHEN 'product.update' THEN 'item.updated'
        ELSE NULL
    END;
    IF NEW.action = 'item_pricing.replace' AND NEW.entity_type = 'variant' THEN
        kind := 'item.updated';
    END IF;
    IF kind IS NULL THEN
        RETURN NULL;
    END IF;
    BEGIN
        IF to_regclass('kawave_control.webhook_endpoints') IS NULL
           OR NOT EXISTS (SELECT 1 FROM kawave_control.webhook_endpoints WHERE status = 'on') THEN
            RETURN NULL;
        END IF;
        IF kind = 'cancelled' THEN
            SELECT CASE original.doc_type
                       WHEN 'sale' THEN 'sale.cancelled'
                       WHEN 'supplier_purchase' THEN 'purchase.cancelled'
                       WHEN 'customer_purchase' THEN 'purchase.cancelled'
                       WHEN 'customer_receipt' THEN 'payment.cancelled'
                       WHEN 'customer_deposit' THEN 'payment.cancelled'
                   END
              INTO kind
              FROM documents reversal
              JOIN documents original ON original.id = reversal.originating_document_id
             WHERE reversal.id = NEW.entity_id;
            IF kind IS NULL THEN
                RETURN NULL;
            END IF;
        END IF;
        IF NEW.action = 'product.update' THEN
            SELECT array_agg(id ORDER BY created_at, id) INTO records
              FROM variants WHERE product_id = NEW.entity_id;
        END IF;
        IF TG_TABLE_SCHEMA = 'public' THEN
            SELECT business_id INTO shop FROM kawave_control.legacy_business
             WHERE schema_name = 'public';
        ELSE
            SELECT business_id INTO shop FROM kawave_control.businesses
             WHERE schema_name = TG_TABLE_SCHEMA;
        END IF;
        INSERT INTO kawave_control.integration_events
            (event_id, business_id, event_type, record_id, record_part, app_id, occurred_at)
        SELECT 'evt_' || replace(gen_random_uuid()::text, '-', ''), shop, kind, record,
               NEW.payload ->> 'revision_id', NEW.actor_snapshot ->> 'app_id', NEW.occurred_at
          FROM unnest(records) AS record
         WHERE EXISTS (
               SELECT 1 FROM kawave_control.webhook_endpoints e
                WHERE e.business_id = shop AND e.status = 'on' AND kind = ANY (e.events));
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'an event for connected applications was not recorded: %', SQLSTATE;
    END;
    RETURN NULL;
END;
$$;

CREATE TRIGGER audit_events_announce AFTER INSERT ON audit_events
    FOR EACH ROW EXECUTE FUNCTION announce_integration_event();
