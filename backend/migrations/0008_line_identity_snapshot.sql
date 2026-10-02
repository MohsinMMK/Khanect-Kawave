-- Additive posted-line identity snapshot for receipts.
-- Existing rows stay NULL (not recorded at posting). Do not backfill.

ALTER TABLE document_lines
    ADD COLUMN identity_snapshot JSONB;
