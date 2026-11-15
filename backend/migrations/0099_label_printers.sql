-- Label printers (reserved 0099). The shop's label printers by brand and
-- model, each with the label rolls loaded in it, so every computer and staff
-- member prints labels with the same choices. Descriptive only: nothing
-- financial or stock-related reads it, so every invariant and sealed document
-- is as before. Printing still goes through the browser print dialog.

CREATE TABLE label_printers (
    id TEXT PRIMARY KEY,
    brand TEXT NOT NULL,
    model TEXT,
    -- The widest strip the print head covers, when known (a 4-inch printer
    -- prints about 104 to 108 mm). Rolls wider than this are refused.
    print_width_mm NUMERIC(5, 2),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    CONSTRAINT label_printers_brand_valid
        CHECK (brand = btrim(brand) AND char_length(brand) BETWEEN 1 AND 60),
    CONSTRAINT label_printers_model_valid
        CHECK (model IS NULL OR (model = btrim(model) AND char_length(model) BETWEEN 1 AND 80)),
    CONSTRAINT label_printers_width_valid
        CHECK (print_width_mm IS NULL OR print_width_mm BETWEEN 20 AND 120),
    CONSTRAINT label_printers_version_valid CHECK (version >= 1)
);

-- One row per roll size loaded in a printer. `across` labels sit side by
-- side on the liner (1 for a single-row roll); the dimensions are the
-- roll's identity, so the same roll is never listed twice for a printer.
CREATE TABLE label_printer_rolls (
    printer_id TEXT NOT NULL REFERENCES label_printers (id) ON DELETE CASCADE,
    width_mm NUMERIC(5, 2) NOT NULL,
    height_mm NUMERIC(5, 2) NOT NULL,
    gap_mm NUMERIC(5, 2) NOT NULL,
    across SMALLINT NOT NULL DEFAULT 1,
    position SMALLINT NOT NULL,
    PRIMARY KEY (printer_id, width_mm, height_mm, gap_mm, across),
    CONSTRAINT label_printer_rolls_width_valid CHECK (width_mm BETWEEN 15 AND 120),
    CONSTRAINT label_printer_rolls_height_valid CHECK (height_mm BETWEEN 10 AND 150),
    CONSTRAINT label_printer_rolls_gap_valid CHECK (gap_mm BETWEEN 0 AND 20),
    CONSTRAINT label_printer_rolls_across_valid CHECK (across BETWEEN 1 AND 4),
    CONSTRAINT label_printer_rolls_row_fits
        CHECK (width_mm * across + gap_mm * (across - 1) <= 120),
    CONSTRAINT label_printer_rolls_position_valid CHECK (position BETWEEN 0 AND 19)
);
