-- Delivery channels (café step P6, owner decision of 3 December 2026). A shop
-- lists the apps and services that deliver its orders (Talabat, Snoonu,
-- Keeta, own delivery), each with the commission percent the app keeps and,
-- for an app that pays the shop, the customer it pays as. A delivery sale
-- may name a channel; the channel's name and percent are frozen on the sale
-- inside its posting transaction and never change. The app's payout is an
-- ordinary customer receipt that may carry the commission, which posts to
-- the expense provisioned below. No document, snapshot or digest changes.

CREATE TABLE sales_channels (
    id TEXT PRIMARY KEY CONSTRAINT sales_channels_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    name TEXT NOT NULL CONSTRAINT sales_channels_name_valid
        CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
    commission_percent NUMERIC(5,2) NOT NULL DEFAULT 0
        CONSTRAINT sales_channels_commission_valid CHECK (commission_percent BETWEEN 0 AND 100),
    customer_id TEXT REFERENCES parties(id),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX sales_channels_name_unique ON sales_channels (lower(name));
-- One channel per paying customer, so a payout names exactly one channel.
CREATE UNIQUE INDEX sales_channels_customer_unique ON sales_channels (customer_id)
    WHERE customer_id IS NOT NULL;

CREATE TABLE document_issue_sale_channels (
    document_id TEXT PRIMARY KEY REFERENCES documents(id),
    channel_id TEXT NOT NULL REFERENCES sales_channels(id),
    channel_name TEXT NOT NULL CONSTRAINT document_issue_sale_channels_name_valid
        CHECK (char_length(channel_name) BETWEEN 1 AND 60),
    commission_percent NUMERIC(5,2) NOT NULL
        CONSTRAINT document_issue_sale_channels_commission_valid
        CHECK (commission_percent BETWEEN 0 AND 100),
    captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX document_issue_sale_channels_channel ON document_issue_sale_channels (channel_id);

-- Only an issued-but-unsealed sale may receive its channel, as with 0120.
CREATE FUNCTION guard_document_issue_sale_channels() RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM documents d
        JOIN document_issue_snapshots i ON i.document_id = d.id
        WHERE d.id = NEW.document_id AND d.doc_type = 'sale'
    ) THEN
        RAISE EXCEPTION 'a sale channel is only captured for an issued sale' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM document_render_snapshots WHERE document_id = NEW.document_id) THEN
        RAISE EXCEPTION 'issued document sale channel is sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER document_issue_sale_channels_insert_guard
    BEFORE INSERT ON document_issue_sale_channels
    FOR EACH ROW EXECUTE FUNCTION guard_document_issue_sale_channels();
CREATE TRIGGER document_issue_sale_channels_immutable
    BEFORE UPDATE OR DELETE ON document_issue_sale_channels
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER document_issue_sale_channels_no_truncate
    BEFORE TRUNCATE ON document_issue_sale_channels
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();

-- 0122's provisioning plus the commission expense, so existing shops and
-- the standard seed (which calls this function) both get it.
CREATE OR REPLACE FUNCTION provision_table_service_accounts()
RETURNS VOID AS $$
DECLARE
    spec RECORD;
    candidate TEXT;
    suffix INTEGER;
BEGIN
    LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
    FOR spec IN SELECT * FROM (VALUES
        ('2150', 'Tips owed to staff', 'liability', 'current_liabilities', 'tips_payable', TRUE),
        ('4150', 'Service charge income', 'revenue', 'income', 'revenue_service_charge', FALSE),
        ('6150', 'Delivery app commission', 'expense', 'operating_expenses', 'channel_commission', TRUE)
    ) AS specs(code, name, nature, report_group, purpose, manual)
    LOOP
        IF EXISTS (SELECT 1 FROM accounts WHERE account_purpose = spec.purpose) THEN
            CONTINUE;
        END IF;
        candidate := spec.code;
        suffix := 0;
        WHILE EXISTS (SELECT 1 FROM accounts WHERE code = candidate OR id = 'acct-' || candidate) LOOP
            suffix := suffix + 1;
            candidate := spec.code || '-' || suffix;
        END LOOP;
        INSERT INTO accounts (id, code, name, nature, report_group, account_purpose,
                              is_control, manual_posting_allowed, is_system, is_active)
        VALUES ('acct-' || candidate, candidate, spec.name, spec.nature, spec.report_group,
                spec.purpose, FALSE, spec.manual, TRUE, TRUE);
    END LOOP;
END;
$$ LANGUAGE plpgsql;
SELECT provision_table_service_accounts();
