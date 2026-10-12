-- Settings redesign (reserved 0083, owner decision 12 Oct 2026). Per-person staff
-- permission adjustments on top of role defaults. Only differences from the role
-- default are stored; owners/admins ignore every row. `permissions_version` is the
-- compare-and-set token for the owner's whole-set replacement and is bumped by every
-- replacement and every role change (which also clears the person's rows).
ALTER TABLE users
    ADD COLUMN permissions_version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT users_permissions_version_positive CHECK (permissions_version >= 1);

CREATE TABLE staff_permission_overrides (
    user_id TEXT NOT NULL REFERENCES users (id),
    permission TEXT NOT NULL
        CONSTRAINT staff_permission_overrides_permission_length
            CHECK (char_length(permission) BETWEEN 1 AND 64),
    allowed BOOLEAN NOT NULL,
    updated_by TEXT NOT NULL REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (user_id, permission)
);
