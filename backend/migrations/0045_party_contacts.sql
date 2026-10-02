-- Optional contact details are kept on the party master record. Posted documents
-- continue to refer to the stable party ID when a record is archived.
ALTER TABLE parties
    ADD COLUMN phone TEXT NOT NULL DEFAULT '',
    ADD COLUMN email TEXT NOT NULL DEFAULT '',
    ADD COLUMN source_context TEXT NOT NULL DEFAULT 'directory'
        CHECK (source_context IN ('directory', 'sale', 'purchase', 'trade_in', 'import'));
