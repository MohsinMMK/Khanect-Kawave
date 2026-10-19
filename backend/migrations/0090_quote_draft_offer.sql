-- Quote draft offer (QT-3). A draft quote keeps its Valid until day, terms and
-- customer reference on the saved draft instead of only in one browser tab.
-- All three are nullable: NULL means "not set on the draft", so the editor
-- prefills the Invoices & quotes settings and issue falls back exactly as
-- before. An empty terms text records that staff cleared the default terms.
-- Issue still freezes its own copy in the quote revision snapshot; these
-- draft columns never change an issued revision.
ALTER TABLE sales_work_items
    ADD COLUMN valid_until DATE,
    ADD COLUMN terms TEXT
        CONSTRAINT sales_work_items_terms_length CHECK (terms IS NULL OR char_length(terms) <= 4000),
    ADD COLUMN customer_reference TEXT
        CONSTRAINT sales_work_items_customer_reference_length
            CHECK (customer_reference IS NULL OR char_length(customer_reference) <= 200);
