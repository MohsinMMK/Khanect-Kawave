-- Customer sheet (owner request 18 Oct 2026). More mobiles and emails for a
-- party and for its contact person, beside the existing single fields. NULL
-- means none; no default, backfill or document write. Issued snapshots never
-- capture these, and nothing financial reads them.
CREATE FUNCTION party_phone_list_valid(phones TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
    SELECT array_ndims(phones) = 1
       AND cardinality(phones) BETWEEN 1 AND 10
       AND NOT EXISTS (
           SELECT 1 FROM unnest(phones) AS phone
           WHERE phone IS NULL
              OR char_length(phone) NOT BETWEEN 1 AND 32
              OR phone !~ '^[0-9+() .-]+$'
              OR btrim(phone) <> phone
       )
$$;

CREATE FUNCTION party_email_list_valid(emails TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
    SELECT array_ndims(emails) = 1
       AND cardinality(emails) BETWEEN 1 AND 10
       AND NOT EXISTS (
           SELECT 1 FROM unnest(emails) AS email
           WHERE email IS NULL
              OR octet_length(email) NOT BETWEEN 3 AND 254
              OR email !~ '^[^[:space:]@]+@[^[:space:]]+$'
       )
$$;

ALTER TABLE parties
    ADD COLUMN extra_phones TEXT[] CONSTRAINT parties_extra_phones_format
        CHECK (extra_phones IS NULL OR party_phone_list_valid(extra_phones)),
    ADD COLUMN extra_emails TEXT[] CONSTRAINT parties_extra_emails_format
        CHECK (extra_emails IS NULL OR party_email_list_valid(extra_emails)),
    ADD COLUMN contact_extra_phones TEXT[] CONSTRAINT parties_contact_extra_phones_format
        CHECK (contact_extra_phones IS NULL OR party_phone_list_valid(contact_extra_phones)),
    ADD COLUMN contact_extra_emails TEXT[] CONSTRAINT parties_contact_extra_emails_format
        CHECK (contact_extra_emails IS NULL OR party_email_list_valid(contact_extra_emails));
