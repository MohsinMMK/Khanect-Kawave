-- Kitchen item ticks (business-type program, wave 2.3): what a cook has made
-- of a ticket, while it is still being made. The ticket and its lines stay
-- frozen; a tick is working state and taken off by deleting its row.
CREATE TABLE kitchen_line_ticks (
    ticket_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    ticked_by_user_id TEXT NOT NULL REFERENCES users (id),
    ticked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (ticket_id, position),
    FOREIGN KEY (ticket_id, position) REFERENCES kitchen_ticket_lines (ticket_id, position)
);
