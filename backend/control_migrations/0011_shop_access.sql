-- Shop access approval (owner decision, 17 Oct 2026).
--
-- A shop started by signup is held after its setup until the product owner
-- lets it in: by the emailed approve link, by the access code the owner
-- hands to the shop, or by the operator command. Every shop that exists
-- before this migration counts as approved (the column default).
--
-- Only hashes are stored. The code hash is bound to the business id; the
-- link hash is a plain token hash. Both are cleared on approval. Failed
-- code entries lock the shop's code box for a while after five misses.

ALTER TABLE kawave_control.businesses
    ADD COLUMN access_status TEXT NOT NULL DEFAULT 'approved'
        CHECK (access_status IN ('pending', 'approved')),
    ADD COLUMN access_code_hash TEXT
        CHECK (access_code_hash IS NULL OR char_length(access_code_hash) = 64),
    ADD COLUMN access_link_hash TEXT
        CHECK (access_link_hash IS NULL OR char_length(access_link_hash) = 64),
    ADD COLUMN access_failures INTEGER NOT NULL DEFAULT 0
        CHECK (access_failures BETWEEN 0 AND 1000),
    ADD COLUMN access_locked_until TIMESTAMPTZ,
    ADD COLUMN access_requested_at TIMESTAMPTZ,
    ADD COLUMN access_approved_at TIMESTAMPTZ,
    ADD COLUMN access_approved_via TEXT
        CHECK (access_approved_via IS NULL OR access_approved_via IN ('code', 'link', 'command')),
    ADD CONSTRAINT businesses_access_secrets_only_pending
        CHECK (access_status = 'pending' OR (access_code_hash IS NULL AND access_link_hash IS NULL)),
    ADD CONSTRAINT businesses_access_approval_shape
        CHECK (access_status = 'approved' OR (access_approved_at IS NULL AND access_approved_via IS NULL)),
    ADD CONSTRAINT businesses_access_secrets_together
        CHECK ((access_code_hash IS NULL) = (access_link_hash IS NULL));

CREATE UNIQUE INDEX businesses_access_link_hash_key
    ON kawave_control.businesses (access_link_hash)
    WHERE access_link_hash IS NOT NULL;

CREATE INDEX businesses_access_pending_idx
    ON kawave_control.businesses (access_requested_at)
    WHERE access_status = 'pending';
