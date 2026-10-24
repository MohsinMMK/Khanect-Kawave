-- Support requests, shop data exports and closing a shop (CON-9, owner
-- decision 24 Oct 2026, `docs/specs/platform.md`, Approved Console
-- contract).
--
-- A support request is what a signed-in person sends from their shop's
-- Help page; the Console reads it in its inbox and marks it done. Requests
-- are never deleted.
--
-- `shop_exports` records each time an owner downloaded their shop's data.
-- The file itself is built when asked and never stored, so this table
-- holds who, when and how much, not the data.
--
-- Closing a shop uses the `closed_at` column from 0014, which already
-- requires a suspension; nothing here deletes a shop's data.

CREATE TABLE kawave_control.support_requests (
    request_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    topic TEXT NOT NULL CONSTRAINT support_requests_topic_valid
        CHECK (topic IN ('question', 'problem', 'account', 'idea')),
    message TEXT NOT NULL CONSTRAINT support_requests_message_valid
        CHECK (char_length(message) BETWEEN 1 AND 2000),
    -- The app page the person was on, for context; empty when unknown.
    page TEXT NOT NULL DEFAULT '' CONSTRAINT support_requests_page_valid
        CHECK (char_length(page) <= 200 AND page !~ '[[:cntrl:]]'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_at TIMESTAMPTZ,
    -- The operator id that marked it done.
    done_by TEXT,
    CONSTRAINT support_requests_done_shape CHECK ((done_at IS NULL) = (done_by IS NULL))
);

CREATE INDEX support_requests_inbox_idx
    ON kawave_control.support_requests (created_at DESC, request_id)
    WHERE done_at IS NULL;
CREATE INDEX support_requests_shop_idx
    ON kawave_control.support_requests (business_id, created_at DESC);
CREATE INDEX support_requests_sender_idx
    ON kawave_control.support_requests (identity_id, created_at DESC);

CREATE TABLE kawave_control.shop_exports (
    export_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses (business_id),
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities (identity_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    tables_count INTEGER NOT NULL CONSTRAINT shop_exports_tables_valid
        CHECK (tables_count >= 0),
    rows_count BIGINT NOT NULL CONSTRAINT shop_exports_rows_valid CHECK (rows_count >= 0),
    size_bytes BIGINT NOT NULL CONSTRAINT shop_exports_size_valid CHECK (size_bytes >= 0)
);

CREATE INDEX shop_exports_shop_idx
    ON kawave_control.shop_exports (business_id, created_at DESC);
