-- Console shop actions (CON-3, owner decision 24 Oct 2026,
-- `docs/specs/platform.md`, Approved Console contract).
--
-- A waiting shop may be declined with a reason the owner reads; the owner
-- may ask again once, and a second decline is final. A shop may be
-- suspended (`businesses.status` keeps meaning provisioning, ready or
-- failed). `internal` marks the owner's own test shop. Notes are private
-- to the Console and never deleted.

ALTER TABLE kawave_control.businesses
    DROP CONSTRAINT businesses_access_status_check,
    ADD CONSTRAINT businesses_access_status_check
        CHECK (access_status IN ('pending', 'approved', 'declined')),
    ADD COLUMN access_declined_at TIMESTAMPTZ,
    ADD COLUMN access_decline_reason TEXT
        CONSTRAINT businesses_access_decline_reason_valid
        CHECK (access_decline_reason IS NULL
               OR char_length(access_decline_reason) BETWEEN 1 AND 500),
    ADD COLUMN access_rerequest_count INTEGER NOT NULL DEFAULT 0
        CONSTRAINT businesses_access_rerequest_count_valid
        CHECK (access_rerequest_count BETWEEN 0 AND 1),
    ADD COLUMN access_info_requested_at TIMESTAMPTZ,
    ADD COLUMN suspended_at TIMESTAMPTZ,
    ADD COLUMN suspended_reason TEXT
        CONSTRAINT businesses_suspended_reason_valid
        CHECK (suspended_reason IS NULL OR char_length(suspended_reason) BETWEEN 1 AND 500),
    ADD COLUMN closed_at TIMESTAMPTZ,
    ADD COLUMN internal BOOLEAN NOT NULL DEFAULT false,
    -- The one "finish your setup" email went out.
    ADD COLUMN setup_nudged_at TIMESTAMPTZ,
    -- A declined shop shows when and why; the last decline stays on the
    -- row after the owner asks again.
    ADD CONSTRAINT businesses_access_decline_shape
        CHECK (access_status <> 'declined'
               OR (access_declined_at IS NOT NULL AND access_decline_reason IS NOT NULL)),
    ADD CONSTRAINT businesses_access_decline_together
        CHECK ((access_declined_at IS NULL) = (access_decline_reason IS NULL)),
    ADD CONSTRAINT businesses_suspension_together
        CHECK ((suspended_at IS NULL) = (suspended_reason IS NULL)),
    -- A closed shop stays suspended.
    ADD CONSTRAINT businesses_closed_is_suspended
        CHECK (closed_at IS NULL OR suspended_at IS NOT NULL);

-- Private notes on a shop. Never deleted; only `pinned` may change.
CREATE TABLE kawave_control.console_shop_notes (
    note_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    author_operator_id TEXT NOT NULL
        REFERENCES kawave_control.console_operators (operator_id),
    body TEXT NOT NULL CONSTRAINT console_shop_notes_body_valid
        CHECK (char_length(body) BETWEEN 1 AND 2000),
    pinned BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX console_shop_notes_business_idx
    ON kawave_control.console_shop_notes (business_id, pinned DESC, created_at DESC);

CREATE FUNCTION kawave_control.console_shop_notes_keep() RETURNS trigger
    LANGUAGE plpgsql AS $$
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

CREATE TRIGGER console_shop_notes_keep_rows
    BEFORE UPDATE OR DELETE ON kawave_control.console_shop_notes
    FOR EACH ROW EXECUTE FUNCTION kawave_control.console_shop_notes_keep();
CREATE TRIGGER console_shop_notes_no_truncate
    BEFORE TRUNCATE ON kawave_control.console_shop_notes
    FOR EACH STATEMENT EXECUTE FUNCTION kawave_control.console_shop_notes_keep();
