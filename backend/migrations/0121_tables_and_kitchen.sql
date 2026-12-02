-- Tables and kitchen (café build step P3, 2 December 2026). The shop's table
-- plan, the order number a held order takes when it is first sent to the
-- kitchen, and kitchen tickets split by station. Working state only: no
-- posted document, render snapshot, digest, stock, ledger or balance changes.

-- The table plan. Held orders and sales keep the table as text (0115, 0120),
-- so nothing references a row here and a table may be removed outright.
CREATE TABLE dining_tables (
    id TEXT PRIMARY KEY CONSTRAINT dining_tables_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    label TEXT NOT NULL CONSTRAINT dining_tables_label_valid
        CHECK (char_length(label) BETWEEN 1 AND 40 AND label = btrim(label)),
    area TEXT CONSTRAINT dining_tables_area_valid
        CHECK (area IS NULL OR (char_length(area) BETWEEN 1 AND 40 AND area = btrim(area))),
    seats INTEGER CONSTRAINT dining_tables_seats_valid CHECK (seats IS NULL OR seats BETWEEN 1 AND 99),
    sort_order INTEGER NOT NULL DEFAULT 0
        CONSTRAINT dining_tables_sort_order_valid CHECK (sort_order >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX dining_tables_label_unique ON dining_tables (lower(label));

-- A held order takes its order number (from 0120's counter) the first time
-- it is sent to the kitchen; the sale that later completes it keeps that
-- number and date. Guests are copied from content like the order type.
ALTER TABLE pos_held_carts
    ADD COLUMN guests INTEGER CONSTRAINT pos_held_carts_guests_valid
        CHECK (guests IS NULL OR guests BETWEEN 1 AND 99),
    ADD COLUMN order_number INTEGER CONSTRAINT pos_held_carts_order_number_positive
        CHECK (order_number IS NULL OR order_number > 0),
    ADD COLUMN order_business_date DATE,
    ADD COLUMN kitchen_sent_at TIMESTAMPTZ,
    ADD CONSTRAINT pos_held_carts_order_number_paired
        CHECK ((order_number IS NULL) = (order_business_date IS NULL)),
    ADD CONSTRAINT pos_held_carts_order_number_unique UNIQUE (order_business_date, order_number);

CREATE FUNCTION guard_pos_held_cart_order_number() RETURNS TRIGGER AS $$
BEGIN
    IF OLD.order_number IS NOT NULL
       AND (NEW.order_number, NEW.order_business_date)
           IS DISTINCT FROM (OLD.order_number, OLD.order_business_date) THEN
        RAISE EXCEPTION 'a held order keeps its order number' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_held_carts_order_number_fixed BEFORE UPDATE ON pos_held_carts
FOR EACH ROW EXECUTE FUNCTION guard_pos_held_cart_order_number();

-- One ticket per station for each send: from a held order's saved version,
-- or from a sale when it posts (lines the kitchen did not have yet). The
-- heading facts are frozen when the ticket is made. Kitchen staff move a
-- ticket new -> ready -> done and may step it back.
CREATE TABLE kitchen_tickets (
    id TEXT PRIMARY KEY CONSTRAINT kitchen_tickets_id_valid CHECK (length(id) BETWEEN 1 AND 128),
    held_cart_id TEXT REFERENCES pos_held_carts (id),
    held_cart_version INTEGER CONSTRAINT kitchen_tickets_held_version_positive
        CHECK (held_cart_version IS NULL OR held_cart_version > 0),
    document_id TEXT REFERENCES documents (id),
    station TEXT NOT NULL CONSTRAINT kitchen_tickets_station_valid
        CHECK (station IN ('kitchen', 'bar', 'counter')),
    order_number INTEGER CONSTRAINT kitchen_tickets_order_number_positive
        CHECK (order_number IS NULL OR order_number > 0),
    order_type TEXT CONSTRAINT kitchen_tickets_order_type_valid
        CHECK (order_type IS NULL OR order_type IN ('dine_in', 'takeaway', 'delivery')),
    table_label TEXT CONSTRAINT kitchen_tickets_table_label_valid
        CHECK (table_label IS NULL OR (char_length(table_label) BETWEEN 1 AND 40 AND table_label = btrim(table_label))),
    guests INTEGER CONSTRAINT kitchen_tickets_guests_valid CHECK (guests IS NULL OR guests BETWEEN 1 AND 99),
    customer_name TEXT CONSTRAINT kitchen_tickets_customer_name_valid
        CHECK (customer_name IS NULL OR char_length(customer_name) BETWEEN 1 AND 200),
    status TEXT NOT NULL DEFAULT 'new' CONSTRAINT kitchen_tickets_status_valid
        CHECK (status IN ('new', 'ready', 'done')),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    ready_by_user_id TEXT REFERENCES users (id),
    ready_at TIMESTAMPTZ,
    done_by_user_id TEXT REFERENCES users (id),
    done_at TIMESTAMPTZ,
    CONSTRAINT kitchen_tickets_source CHECK (
        (held_cart_id IS NOT NULL AND held_cart_version IS NOT NULL AND document_id IS NULL)
        OR (document_id IS NOT NULL AND held_cart_version IS NULL)
    ),
    CONSTRAINT kitchen_tickets_ready_facts CHECK (
        (ready_at IS NULL) = (ready_by_user_id IS NULL)
        AND (status = 'new') = (ready_at IS NULL AND done_at IS NULL)
    ),
    CONSTRAINT kitchen_tickets_done_facts CHECK (
        (done_at IS NULL) = (done_by_user_id IS NULL)
        AND (status = 'done') = (done_at IS NOT NULL)
    ),
    CONSTRAINT kitchen_tickets_held_send_unique UNIQUE (held_cart_id, held_cart_version, station),
    CONSTRAINT kitchen_tickets_document_unique UNIQUE (document_id, station)
);
CREATE INDEX kitchen_tickets_open_idx ON kitchen_tickets (created_at, id) WHERE status <> 'done';
CREATE INDEX kitchen_tickets_done_recent_idx ON kitchen_tickets (done_at DESC, id DESC) WHERE status = 'done';
CREATE INDEX kitchen_tickets_held_cart_idx ON kitchen_tickets (held_cart_id) WHERE held_cart_id IS NOT NULL;

-- Positive quantity: make this many (more). Negative: stop this many. Zero:
-- the line's note changed. Labels (with the product's second-language
-- name, 0117) and options are frozen text.
CREATE TABLE kitchen_ticket_lines (
    ticket_id TEXT NOT NULL REFERENCES kitchen_tickets (id),
    position INTEGER NOT NULL CONSTRAINT kitchen_ticket_lines_position_valid CHECK (position >= 0),
    client_line_id TEXT CONSTRAINT kitchen_ticket_lines_client_line_valid
        CHECK (client_line_id IS NULL OR length(client_line_id) BETWEEN 1 AND 128),
    variant_id TEXT,
    label TEXT NOT NULL CONSTRAINT kitchen_ticket_lines_label_valid
        CHECK (char_length(label) BETWEEN 1 AND 300),
    local_label TEXT CONSTRAINT kitchen_ticket_lines_local_label_valid
        CHECK (local_label IS NULL OR char_length(local_label) BETWEEN 1 AND 200),
    options TEXT NOT NULL DEFAULT '' CONSTRAINT kitchen_ticket_lines_options_valid
        CHECK (char_length(options) <= 1000),
    options_key TEXT NOT NULL DEFAULT '' CONSTRAINT kitchen_ticket_lines_options_key_valid
        CHECK (char_length(options_key) <= 4000),
    quantity NUMERIC(20, 3) NOT NULL,
    note TEXT NOT NULL DEFAULT '' CONSTRAINT kitchen_ticket_lines_note_valid
        CHECK (char_length(note) <= 500),
    added BOOLEAN NOT NULL DEFAULT FALSE,
    note_changed BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (ticket_id, position),
    CONSTRAINT kitchen_ticket_lines_quantity_valid CHECK ((quantity = 0) = note_changed)
);

-- Tickets are never deleted; only the status and its stamps change.
CREATE FUNCTION guard_kitchen_ticket() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'kitchen tickets are kept' USING ERRCODE = '23514';
    END IF;
    IF (NEW.id, NEW.held_cart_id, NEW.held_cart_version, NEW.document_id, NEW.station,
        NEW.order_number, NEW.order_type, NEW.table_label, NEW.guests, NEW.customer_name,
        NEW.created_by_user_id, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.held_cart_id, OLD.held_cart_version, OLD.document_id, OLD.station,
        OLD.order_number, OLD.order_type, OLD.table_label, OLD.guests, OLD.customer_name,
        OLD.created_by_user_id, OLD.created_at) THEN
        RAISE EXCEPTION 'a kitchen ticket keeps what it says' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER kitchen_tickets_guard BEFORE UPDATE OR DELETE ON kitchen_tickets
FOR EACH ROW EXECUTE FUNCTION guard_kitchen_ticket();

CREATE FUNCTION forbid_kitchen_ticket_line_change() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'kitchen ticket lines never change' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER kitchen_ticket_lines_immutable BEFORE UPDATE OR DELETE ON kitchen_ticket_lines
FOR EACH ROW EXECUTE FUNCTION forbid_kitchen_ticket_line_change();
CREATE TRIGGER kitchen_tickets_no_truncate BEFORE TRUNCATE ON kitchen_tickets
FOR EACH STATEMENT EXECUTE FUNCTION forbid_kitchen_ticket_line_change();
CREATE TRIGGER kitchen_ticket_lines_no_truncate BEFORE TRUNCATE ON kitchen_ticket_lines
FOR EACH STATEMENT EXECUTE FUNCTION forbid_kitchen_ticket_line_change();
