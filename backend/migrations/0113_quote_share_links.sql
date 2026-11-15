-- Quote view links shared outside email (WhatsApp or a copied link) and the
-- channel every grant was shared on. A shared link has view scope and no
-- recipient email: the customer can read the quote and contact the shop, but
-- only an emailed approve link can accept or decline it.

ALTER TABLE quote_resource_grants ALTER COLUMN recipient_email DROP NOT NULL;

-- Every earlier grant came from an email send. The default fills existing rows
-- without firing the immutability trigger and is then dropped, so the
-- application always names the channel.
ALTER TABLE quote_resource_grants
    ADD COLUMN channel TEXT NOT NULL DEFAULT 'email';
ALTER TABLE quote_resource_grants ALTER COLUMN channel DROP DEFAULT;

ALTER TABLE quote_resource_grants
    ADD CONSTRAINT quote_resource_grants_channel_check
        CHECK (channel IN ('email', 'whatsapp', 'link')),
    ADD CONSTRAINT quote_resource_grants_channel_binding_check
        CHECK ((channel = 'email' AND recipient_email IS NOT NULL)
            OR (channel <> 'email' AND scope = 'view' AND recipient_email IS NULL));

-- The channel is part of the frozen grant binding.
CREATE OR REPLACE FUNCTION protect_quote_resource_grant() RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql;
