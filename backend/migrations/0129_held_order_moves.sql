-- Items moved between open orders (business-type program, wave 2.2). Moving,
-- splitting and merging are one action; each order still becomes one sale.
-- Working state only: nothing posted, no stock, ledger or balance reads it.
--
-- `sent_quantity` is how much of the moved quantity the kitchen already had.
-- The order it left stops counting it as sent and the order it joined starts
-- to, so the kitchen neither makes it twice nor is told to stop it. The
-- label, options and note are the words the kitchen was given.
CREATE TABLE held_order_moved_items (
    move_id TEXT NOT NULL CONSTRAINT held_order_moved_items_move_id_valid
        CHECK (length(move_id) BETWEEN 1 AND 128),
    position INTEGER NOT NULL CONSTRAINT held_order_moved_items_position_valid CHECK (position >= 0),
    from_held_cart_id TEXT NOT NULL REFERENCES pos_held_carts (id),
    -- The version this move made of the order it left; an order emptied by
    -- the move is closed at that version.
    from_version INTEGER NOT NULL CONSTRAINT held_order_moved_items_from_version_positive
        CHECK (from_version > 0),
    to_held_cart_id TEXT NOT NULL REFERENCES pos_held_carts (id),
    from_client_line_id TEXT NOT NULL CONSTRAINT held_order_moved_items_from_line_valid
        CHECK (length(from_client_line_id) BETWEEN 1 AND 128),
    to_client_line_id TEXT NOT NULL CONSTRAINT held_order_moved_items_to_line_valid
        CHECK (length(to_client_line_id) BETWEEN 1 AND 128),
    variant_id TEXT,
    -- Empty when the line had no quantity yet.
    quantity NUMERIC(20, 4) CONSTRAINT held_order_moved_items_quantity_positive
        CHECK (quantity IS NULL OR quantity > 0),
    sent_quantity NUMERIC(20, 4) NOT NULL DEFAULT 0,
    label TEXT NOT NULL DEFAULT '' CONSTRAINT held_order_moved_items_label_valid
        CHECK (char_length(label) <= 300),
    local_label TEXT CONSTRAINT held_order_moved_items_local_label_valid
        CHECK (local_label IS NULL OR char_length(local_label) BETWEEN 1 AND 200),
    options TEXT NOT NULL DEFAULT '' CONSTRAINT held_order_moved_items_options_valid
        CHECK (char_length(options) <= 1000),
    options_key TEXT NOT NULL DEFAULT '' CONSTRAINT held_order_moved_items_options_key_valid
        CHECK (char_length(options_key) <= 4000),
    note TEXT NOT NULL DEFAULT '' CONSTRAINT held_order_moved_items_note_valid
        CHECK (char_length(note) <= 500),
    moved_by_user_id TEXT NOT NULL REFERENCES users (id),
    moved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (move_id, position),
    CONSTRAINT held_order_moved_items_two_orders CHECK (from_held_cart_id <> to_held_cart_id),
    CONSTRAINT held_order_moved_items_sent_valid
        CHECK (sent_quantity >= 0 AND (sent_quantity = 0 OR sent_quantity <= quantity))
);
CREATE INDEX held_order_moved_items_from_idx ON held_order_moved_items (from_held_cart_id);
CREATE INDEX held_order_moved_items_to_idx ON held_order_moved_items (to_held_cart_id);

CREATE FUNCTION forbid_held_order_moved_item_change() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'moved items never change' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER held_order_moved_items_immutable BEFORE UPDATE OR DELETE ON held_order_moved_items
FOR EACH ROW EXECUTE FUNCTION forbid_held_order_moved_item_change();
CREATE TRIGGER held_order_moved_items_no_truncate BEFORE TRUNCATE ON held_order_moved_items
FOR EACH STATEMENT EXECUTE FUNCTION forbid_held_order_moved_item_change();
