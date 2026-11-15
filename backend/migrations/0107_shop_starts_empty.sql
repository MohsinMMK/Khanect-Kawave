-- Empty start (reserved 0107; owner approval 15 Nov 2026, "Approve all").
-- A shop set up from now on opens its record tables with only the name
-- column; staff add the columns they need. Shops set up before keep the
-- columns they have (FALSE). Setup's first completion sets it once.
-- Descriptive only: no document, posting, price or stock rule reads it.

ALTER TABLE shop_settings
    ADD COLUMN starts_empty BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN shop_settings.starts_empty IS
    'Record tables open with only the name column; set at first setup completion from 0107 on.';
