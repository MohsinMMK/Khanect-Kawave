-- Shop calendar (owner decision 3 Nov 2026). One shared staff calendar: every
-- active staff member sees, adds, moves and edits every event; the owner
-- removes any event and others remove only their own. Events are marked
-- removed and never deleted. Nothing financial or stock-related reads this
-- table; it only describes what staff planned.
--
-- `start_value` and `end_value` keep the instants exactly as the client sent
-- them: `YYYY-MM-DDTHH:MM[:SS](Z|+HH:MM|-HH:MM)` for a timed event, or
-- `YYYY-MM-DD` for an all-day event whose end date is exclusive.
-- `range_start` and `range_end` are the same span as instants for range
-- queries; an all-day date resolves at midnight in `business_time_zone()`.
-- `recurrence_until` is a generous upper bound on when the last occurrence of
-- a recurring master ends, worked out by the API from the rule's UNTIL or
-- COUNT; `NULL` means open-ended or not safely boundable, and such masters
-- are returned for every later range.
-- The API checks every field; the constraints below are the backstop.
CREATE TABLE calendar_events (
    id TEXT PRIMARY KEY
        CONSTRAINT calendar_events_id_shape
        CHECK (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$'),
    title TEXT NOT NULL
        CONSTRAINT calendar_events_title_valid
        CHECK (char_length(title) BETWEEN 1 AND 200 AND btrim(title) <> ''),
    description TEXT
        CONSTRAINT calendar_events_description_length
        CHECK (description IS NULL OR char_length(description) <= 4000),
    location TEXT
        CONSTRAINT calendar_events_location_length
        CHECK (location IS NULL OR char_length(location) <= 300),
    meeting_url TEXT
        CONSTRAINT calendar_events_meeting_url_valid
        CHECK (meeting_url IS NULL
               OR (char_length(meeting_url) <= 2000 AND meeting_url ~ '^https://[^[:space:]]+$')),
    color TEXT
        CONSTRAINT calendar_events_color_valid
        CHECK (color IS NULL OR color IN ('blue', 'violet', 'emerald', 'amber', 'rose')),
    calendar_id TEXT
        CONSTRAINT calendar_events_calendar_id_length
        CHECK (calendar_id IS NULL OR char_length(calendar_id) BETWEEN 1 AND 64),
    busy BOOLEAN,
    all_day BOOLEAN NOT NULL,
    start_value TEXT NOT NULL,
    end_value TEXT NOT NULL,
    range_start TIMESTAMPTZ NOT NULL,
    range_end TIMESTAMPTZ NOT NULL,
    time_zone TEXT
        CONSTRAINT calendar_events_time_zone_length
        CHECK (time_zone IS NULL OR char_length(time_zone) BETWEEN 1 AND 64),
    rrule TEXT
        CONSTRAINT calendar_events_rrule_valid
        CHECK (rrule IS NULL OR (char_length(rrule) <= 500 AND strpos(rrule, 'FREQ=') > 0)),
    recurrence_until TIMESTAMPTZ,
    exdates TEXT[]
        CONSTRAINT calendar_events_exdates_valid
        CHECK (exdates IS NULL
               OR (cardinality(exdates) <= 500
                   AND array_position(exdates, NULL) IS NULL)),
    recurrence_id TEXT
        CONSTRAINT calendar_events_recurrence_id_length
        CHECK (recurrence_id IS NULL OR char_length(recurrence_id) BETWEEN 10 AND 40),
    reminders JSONB
        CONSTRAINT calendar_events_reminders_valid
        CHECK (reminders IS NULL
               OR (jsonb_typeof(reminders) = 'array' AND jsonb_array_length(reminders) <= 10)),
    attendees JSONB
        CONSTRAINT calendar_events_attendees_valid
        CHECK (attendees IS NULL
               OR (jsonb_typeof(attendees) = 'array' AND jsonb_array_length(attendees) <= 50)),
    organizer TEXT
        CONSTRAINT calendar_events_organizer_valid
        CHECK (organizer IS NULL OR (char_length(organizer) <= 254 AND strpos(organizer, '@') > 1)),
    resource_user_id TEXT REFERENCES users (id),
    version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT calendar_events_version_positive CHECK (version >= 1),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    removed_by_user_id TEXT REFERENCES users (id),
    removed_at TIMESTAMPTZ,
    idempotency_key TEXT
        CONSTRAINT calendar_events_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT,
    CONSTRAINT calendar_events_idempotency_facts
        CHECK ((idempotency_key IS NULL) = (request_hash IS NULL)),
    CONSTRAINT calendar_events_instant_shape CHECK (
        CASE WHEN all_day THEN
            start_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            AND end_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        ELSE
            start_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$'
            AND end_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2})?(Z|[+-][0-9]{2}:[0-9]{2})$'
        END
    ),
    -- At most 366 days; one extra day absorbs zone shifts between midnights.
    CONSTRAINT calendar_events_range_valid
        CHECK (range_end > range_start AND range_end - range_start <= interval '367 days'),
    CONSTRAINT calendar_events_recurrence_until_valid
        CHECK (recurrence_until IS NULL
               OR (rrule IS NOT NULL AND recurrence_until >= range_end)),
    CONSTRAINT calendar_events_removed_facts
        CHECK ((removed_at IS NULL) = (removed_by_user_id IS NULL))
);

CREATE UNIQUE INDEX calendar_events_author_idempotency_key
    ON calendar_events (created_by_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Live events overlapping a range, and live recurring masters starting
-- before the range end whose series has not ended before the range start.
CREATE INDEX calendar_events_live_range
    ON calendar_events (range_start, range_end) WHERE removed_at IS NULL;
CREATE INDEX calendar_events_live_recurring
    ON calendar_events (range_start, recurrence_until)
    WHERE removed_at IS NULL AND rrule IS NOT NULL;

-- Removed, never deleted: a removed event is frozen, and the identity, author
-- and request key of every event never change.
CREATE FUNCTION guard_calendar_event() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'calendar events are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed calendar events are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
        RAISE EXCEPTION 'calendar event identity is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER calendar_events_guard
    BEFORE UPDATE OR DELETE ON calendar_events
    FOR EACH ROW EXECUTE FUNCTION guard_calendar_event();

CREATE FUNCTION refuse_calendar_events_truncate() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'calendar events are removed, never deleted' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER calendar_events_no_truncate
    BEFORE TRUNCATE ON calendar_events
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_calendar_events_truncate();
