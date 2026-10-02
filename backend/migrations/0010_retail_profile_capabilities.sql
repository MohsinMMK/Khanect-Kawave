-- Profile controls are descriptive configuration only. They must never rewrite
-- posted documents, stock, device records, balances, or accounting policy.

ALTER TABLE shop_settings
    ADD COLUMN business_profile TEXT NOT NULL DEFAULT 'electronics'
        CHECK (business_profile IN ('electronics', 'general_retail')),
    ADD COLUMN capability_device_identity BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN capability_trade_ins BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN capability_warranties BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN capability_immediate_services BOOLEAN NOT NULL DEFAULT TRUE,
    ADD CONSTRAINT shop_settings_capability_dependencies CHECK (
        (NOT capability_trade_ins OR capability_device_identity)
        AND (NOT capability_warranties OR capability_device_identity)
        AND (business_profile <> 'electronics' OR capability_device_identity)
    );
