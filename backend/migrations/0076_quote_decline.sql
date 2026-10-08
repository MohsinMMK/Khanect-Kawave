-- Invoice/quotation redesign B3 (reserved 0076). A customer may decline the
-- current pending quotation revision through an approve-scope link. Decline is
-- operational evidence only: no stock, ledger, receivable or reservation effect.

-- Replace only this relation's state CHECK (relation-scoped via conrelid, so
-- it is safe once per business schema; see 0047's repair rationale).
DO $$
DECLARE
    existing_name TEXT;
BEGIN
    FOR existing_name IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'quote_revisions'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%state%''pending''%''cancelled''%'
    LOOP
        EXECUTE format('ALTER TABLE quote_revisions DROP CONSTRAINT %I', existing_name);
    END LOOP;
END
$$;

ALTER TABLE quote_revisions ADD CONSTRAINT quote_revisions_state_valid
    CHECK (state IN ('pending', 'accepted', 'superseded', 'cancelled', 'declined'));

-- Identical to 0053 except pending may also become declined. Declined is
-- terminal for the revision; staff revise the quotation to issue a new one.
CREATE OR REPLACE FUNCTION protect_quote_revision_snapshot() RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql;

-- One immutable decline per revision. The customer reason is staff-visible and
-- is never echoed to the public customer view.
CREATE TABLE quote_decline_receipts (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    work_item_id TEXT NOT NULL REFERENCES sales_work_items(id),
    revision_id TEXT NOT NULL CONSTRAINT quote_decline_receipts_revision_unique UNIQUE,
    snapshot_hash TEXT NOT NULL,
    actor_kind TEXT NOT NULL CONSTRAINT quote_decline_receipts_actor_kind_valid
        CHECK (actor_kind = 'customer_recipient'),
    grant_id TEXT NOT NULL REFERENCES quote_resource_grants(id),
    recipient_email TEXT NOT NULL CONSTRAINT quote_decline_receipts_recipient_length
        CHECK (length(recipient_email) BETWEEN 3 AND 254),
    reason TEXT CONSTRAINT quote_decline_receipts_reason_length
        CHECK (reason IS NULL OR (char_length(reason) BETWEEN 1 AND 1000 AND btrim(reason) <> '')),
    evidence JSONB NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
    receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
    declined_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (revision_id, business_id, work_item_id, snapshot_hash)
        REFERENCES quote_revisions(id, business_id, work_item_id, snapshot_hash)
);

CREATE INDEX quote_decline_receipts_work_idx
    ON quote_decline_receipts (work_item_id, declined_at DESC);

CREATE TRIGGER quote_decline_receipt_immutable BEFORE UPDATE OR DELETE ON quote_decline_receipts
FOR EACH ROW EXECUTE FUNCTION protect_quote_immutable_fact();
CREATE TRIGGER quote_decline_receipt_no_truncate BEFORE TRUNCATE ON quote_decline_receipts
FOR EACH STATEMENT EXECUTE FUNCTION protect_quote_immutable_fact();
