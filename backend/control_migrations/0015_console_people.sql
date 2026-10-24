-- Console people actions (CON-4, owner decision 24 Oct 2026,
-- `docs/specs/platform.md`, Approved Console contract).
--
-- A Console email change is confirmed from the new inbox with a
-- single-use capability: `email_normalized` holds the new address and
-- `credential_version` the account's version when it was asked, so a
-- password or account change in between ends the link. No new table.

ALTER TABLE kawave_control.lifecycle_caps
    DROP CONSTRAINT lifecycle_caps_purpose_check,
    ADD CONSTRAINT lifecycle_caps_purpose_check
        CHECK (purpose IN ('setup', 'reset', 'invite', 'email_change'));
