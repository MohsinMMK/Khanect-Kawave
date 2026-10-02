-- Optional catalog barcode, canonicalized by the application before persistence.
-- A barcode identifies one sellable variant; leading zeroes remain significant.

ALTER TABLE variants
    ADD COLUMN barcode TEXT;

ALTER TABLE variants
    ADD CONSTRAINT variants_barcode_not_blank
    CHECK (barcode IS NULL OR btrim(barcode) <> '');

CREATE UNIQUE INDEX variants_barcode_unique
    ON variants (barcode)
    WHERE barcode IS NOT NULL;
