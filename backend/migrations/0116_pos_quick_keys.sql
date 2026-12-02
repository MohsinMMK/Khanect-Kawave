-- Quick keys in Sell (reserved 0116). The shop's grid of one-tap item and
-- service keys, shared by every till: pages in order, each with its keys in
-- order. One row holds the whole layout with a version, so a save names the
-- version it replaces and one device never silently overwrites another's
-- change. Descriptive only: nothing financial or stock-related reads it, so
-- every invariant and sealed document is as before.

CREATE TABLE pos_quick_keys (
    -- Always 'shop': the layout is one per shop.
    id TEXT PRIMARY KEY DEFAULT 'shop',
    -- [{"name": "Drinks", "keys": [{"kind": "variant", "id": "..."}]}]
    pages JSONB NOT NULL,
    version BIGINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    CONSTRAINT pos_quick_keys_one_layout CHECK (id = 'shop'),
    CONSTRAINT pos_quick_keys_pages_valid CHECK (jsonb_typeof(pages) = 'array'),
    CONSTRAINT pos_quick_keys_version_valid CHECK (version >= 1)
);
