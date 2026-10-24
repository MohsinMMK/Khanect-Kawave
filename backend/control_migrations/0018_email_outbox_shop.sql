-- Which shop a queued email is about (CON-7, owner decision 24 Oct 2026,
-- `docs/specs/platform.md`, Approved Console contract). Staff notices set
-- it so each shop has its own share of the daily staff budget (EMAIL-1)
-- and the Console can show each shop's use. Rows queued earlier, and mail
-- that is not about one shop, keep NULL. Routing metadata only: no
-- message content is added.

ALTER TABLE kawave_control.email_outbox ADD COLUMN business_id TEXT;

CREATE INDEX email_outbox_business_recent_idx
    ON kawave_control.email_outbox (business_id, created_at)
    WHERE business_id IS NOT NULL;
