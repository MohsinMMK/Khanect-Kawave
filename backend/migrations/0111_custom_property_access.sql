-- Who may see or change each of the shop's own properties (reserved 0111;
-- owner decisions 5 and 8, 15 Nov 2026, DB-1). Access is per role, never
-- per person: the owner always sees and changes every property; for the
-- accountant and the cashier a rule can only narrow it, to `read` (seen,
-- never changed) or `hidden` (never sent to them). No row means `edit`.
-- The built-in fields keep the limits Kawave sets in code (a cashier never
-- sees credit or cost). Only the owner writes a rule. Descriptive only: no
-- document, posting, price or stock rule reads it.

CREATE TABLE custom_property_access (
    property_id TEXT NOT NULL REFERENCES custom_properties (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('accountant', 'cashier')),
    access TEXT NOT NULL CHECK (access IN ('read', 'hidden')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    PRIMARY KEY (property_id, role)
);
