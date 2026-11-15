-- Saved database views (reserved 0103). The views a person keeps on a
-- register (its tabs, with each one's layout, filters, sorting, grouping
-- and columns) follow them to any device, and the owner can share views
-- with the whole shop. One row holds the whole ordered list of views for
-- one register: a person's own (`user_id` set) or the shop's shared ones
-- (`user_id` NULL). Descriptive only: nothing financial or stock-related
-- reads them, so every invariant and sealed document is as before.

CREATE TABLE database_view_sets (
    id TEXT PRIMARY KEY,
    -- The register the views belong to, such as 'kawave.customers.views.v1'.
    register TEXT NOT NULL,
    -- Whose views these are; NULL for the views shared with the shop.
    user_id TEXT REFERENCES users (id),
    -- The views in tab order: [{"id": "...", "name": "...", "layout": "..."}]
    -- with each view's own settings beside them.
    views JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    CONSTRAINT database_view_sets_register_valid
        CHECK (register ~ '^[a-z0-9][a-z0-9._:-]{0,119}$'),
    CONSTRAINT database_view_sets_views_valid
        CHECK (jsonb_typeof(views) = 'array' AND jsonb_array_length(views) > 0)
);

-- One set of own views per person and register.
CREATE UNIQUE INDEX database_view_sets_personal_unique
    ON database_view_sets (register, user_id)
    WHERE user_id IS NOT NULL;

-- One set of shared views per register.
CREATE UNIQUE INDEX database_view_sets_shared_unique
    ON database_view_sets (register)
    WHERE user_id IS NULL;

-- Reading everything one person sees: their own sets and the shared ones.
CREATE INDEX database_view_sets_user_idx ON database_view_sets (user_id);
