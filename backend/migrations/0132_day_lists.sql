-- Opening and closing lists and handover notes (business-type program, wave
-- 4.2, 11 December 2026). Working state only: no posted document, stock,
-- ledger or balance record changes.

-- What staff do to open or close the shop. An item taken off a list keeps
-- its row, so the days it was ticked still read.
CREATE TABLE day_list_items (
    id TEXT PRIMARY KEY CONSTRAINT day_list_items_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    list TEXT NOT NULL CONSTRAINT day_list_items_list_valid CHECK (list IN ('opening', 'closing')),
    label TEXT NOT NULL CONSTRAINT day_list_items_label_valid
        CHECK (char_length(label) BETWEEN 1 AND 120 AND label = btrim(label)),
    sort_order INTEGER NOT NULL CONSTRAINT day_list_items_sort_order_valid CHECK (sort_order >= 0),
    removed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX day_list_items_label_unique ON day_list_items (list, lower(label))
    WHERE removed_at IS NULL;

-- One tick per item and shop day; untick deletes it.
CREATE TABLE day_list_ticks (
    item_id TEXT NOT NULL REFERENCES day_list_items (id),
    business_date DATE NOT NULL,
    ticked_by_user_id TEXT NOT NULL REFERENCES users (id),
    ticked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (item_id, business_date)
);

-- What one shift tells the next. Written once; never changed.
CREATE TABLE handover_notes (
    id TEXT PRIMARY KEY CONSTRAINT handover_notes_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    note TEXT NOT NULL CONSTRAINT handover_notes_note_valid CHECK (char_length(note) BETWEEN 1 AND 2000),
    written_by_user_id TEXT NOT NULL REFERENCES users (id),
    written_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX handover_notes_written ON handover_notes (written_at DESC, id DESC);
