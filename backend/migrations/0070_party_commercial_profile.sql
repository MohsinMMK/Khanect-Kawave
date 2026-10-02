-- S1/coordinator reserved 0070 exclusively to S2. No profile or historical
-- document backfill: absent legacy identity stays NULL.
ALTER TABLE parties
    ADD COLUMN legal_name TEXT CONSTRAINT parties_legal_name_length
        CHECK (legal_name IS NULL OR (char_length(legal_name) BETWEEN 1 AND 200
                                     AND btrim(legal_name) <> '')),
    ADD COLUMN address TEXT CONSTRAINT parties_address_length
        CHECK (address IS NULL OR (char_length(address) BETWEEN 1 AND 2000
                                  AND btrim(address) <> '')),
    ADD COLUMN contact_name TEXT CONSTRAINT parties_contact_name_length
        CHECK (contact_name IS NULL OR (char_length(contact_name) BETWEEN 1 AND 200
                                       AND btrim(contact_name) <> ''));
