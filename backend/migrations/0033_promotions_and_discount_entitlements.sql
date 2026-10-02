-- Phase 3 promotion truth and immutable line-level discount entitlements.
-- Promotion time is persisted as UTC instants. API input/output owns Asia/Qatar conversion.

CREATE TABLE promotions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    discount_kind TEXT NOT NULL CHECK (discount_kind IN ('percentage', 'fixed_qar')),
    discount_value NUMERIC(20, 2) NOT NULL CHECK (discount_value > 0),
    priority INTEGER NOT NULL DEFAULT 0,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at),
    CHECK (discount_kind <> 'percentage' OR discount_value <= 100)
);

CREATE TABLE promotion_item_eligibilities (
    promotion_id TEXT NOT NULL REFERENCES promotions (id) ON DELETE CASCADE,
    item_kind TEXT NOT NULL CHECK (item_kind IN ('variant', 'service')),
    item_id TEXT NOT NULL,
    PRIMARY KEY (promotion_id, item_kind, item_id)
);

CREATE TABLE promotion_category_eligibilities (
    promotion_id TEXT NOT NULL REFERENCES promotions (id) ON DELETE CASCADE,
    category_id TEXT NOT NULL REFERENCES catalog_categories (id),
    PRIMARY KEY (promotion_id, category_id)
);

CREATE TABLE promotion_customer_group_eligibilities (
    promotion_id TEXT NOT NULL REFERENCES promotions (id) ON DELETE CASCADE,
    customer_group_id TEXT NOT NULL REFERENCES customer_groups (id),
    PRIMARY KEY (promotion_id, customer_group_id)
);

CREATE INDEX promotions_active_window_idx
    ON promotions (starts_at, ends_at, priority DESC, id)
    WHERE is_active;
CREATE INDEX promotion_item_eligibilities_lookup_idx
    ON promotion_item_eligibilities (item_kind, item_id, promotion_id);

ALTER TABLE sales_work_lines
    ADD COLUMN net_entitlement NUMERIC(20, 2) CHECK (net_entitlement >= 0 AND net_entitlement <= line_amount);
ALTER TABLE sales_work_fulfillment_lines
    ADD COLUMN net_entitlement NUMERIC(20, 2) CHECK (net_entitlement >= 0 AND net_entitlement <= line_amount);
