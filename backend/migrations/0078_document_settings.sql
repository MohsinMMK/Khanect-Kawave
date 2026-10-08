-- Invoice/quotation round 2 R2-BA (reserved 0078). "Invoices & quotes"
-- configuration on the single shop_settings row. Every column is nullable or
-- defaulted, so existing rows keep today's behaviour: no prefix means the
-- existing KW-SI-/QT- number formats, no text means nothing extra is printed.
-- Issued documents never read these columns later; new issues freeze them.
ALTER TABLE shop_settings
    ADD COLUMN quote_validity_days INTEGER
        CONSTRAINT shop_settings_quote_validity_days_range
        CHECK (quote_validity_days IS NULL OR quote_validity_days BETWEEN 1 AND 365),
    ADD COLUMN invoice_default_notes TEXT
        CONSTRAINT shop_settings_invoice_default_notes_valid
        CHECK (invoice_default_notes IS NULL OR (char_length(invoice_default_notes) BETWEEN 1 AND 2000
               AND btrim(invoice_default_notes) <> '')),
    ADD COLUMN quote_default_terms TEXT
        CONSTRAINT shop_settings_quote_default_terms_valid
        CHECK (quote_default_terms IS NULL OR (char_length(quote_default_terms) BETWEEN 1 AND 4000
               AND btrim(quote_default_terms) <> '')),
    ADD COLUMN payment_details_text TEXT
        CONSTRAINT shop_settings_payment_details_text_valid
        CHECK (payment_details_text IS NULL OR (char_length(payment_details_text) BETWEEN 1 AND 2000
               AND btrim(payment_details_text) <> '')),
    ADD COLUMN receipt_footer_text TEXT
        CONSTRAINT shop_settings_receipt_footer_text_valid
        CHECK (receipt_footer_text IS NULL OR (char_length(receipt_footer_text) BETWEEN 1 AND 500
               AND btrim(receipt_footer_text) <> '')),
    ADD COLUMN return_policy_text TEXT
        CONSTRAINT shop_settings_return_policy_text_valid
        CHECK (return_policy_text IS NULL OR (char_length(return_policy_text) BETWEEN 1 AND 2000
               AND btrim(return_policy_text) <> '')),
    ADD COLUMN receipt_shows_reference_notes BOOLEAN NOT NULL DEFAULT FALSE,
    -- Uppercase letters/digits with single inner hyphens, 1..12 characters.
    ADD COLUMN invoice_number_prefix TEXT
        CONSTRAINT shop_settings_invoice_number_prefix_valid
        CHECK (invoice_number_prefix IS NULL OR (invoice_number_prefix ~ '^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$'
               AND strpos(invoice_number_prefix, '--') = 0)),
    ADD COLUMN quote_number_prefix TEXT
        CONSTRAINT shop_settings_quote_number_prefix_valid
        CHECK (quote_number_prefix IS NULL OR (quote_number_prefix ~ '^[A-Z0-9]([A-Z0-9-]{0,10}[A-Z0-9])?$'
               AND strpos(quote_number_prefix, '--') = 0));
