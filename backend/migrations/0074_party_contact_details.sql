-- Coordinator reserved 0074 exclusively to S2 on clean 6e5f9e2 contacts base.
-- Nullable descriptive contact facts only; no default/backfill or document write.
ALTER TABLE parties
    ADD COLUMN contact_email TEXT CONSTRAINT parties_contact_email_length
        CHECK (contact_email IS NULL OR (octet_length(contact_email) BETWEEN 1 AND 254
                                        AND btrim(contact_email) <> '')),
    ADD COLUMN contact_role TEXT CONSTRAINT parties_contact_role_length
        CHECK (contact_role IS NULL OR (char_length(contact_role) BETWEEN 1 AND 200
                                       AND btrim(contact_role) <> ''));
