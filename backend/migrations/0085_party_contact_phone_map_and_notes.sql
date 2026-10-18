-- Customer sheet (owner request 18 Oct 2026). Two nullable descriptive party
-- facts and a dated notes list. No default, backfill or document write: issued
-- snapshots never capture these, and nothing financial reads them.
ALTER TABLE parties
    ADD COLUMN contact_phone TEXT CONSTRAINT parties_contact_phone_format
        CHECK (contact_phone IS NULL OR (char_length(contact_phone) BETWEEN 1 AND 32
                                         AND contact_phone ~ '^[0-9+() .-]+$')),
    ADD COLUMN map_url TEXT CONSTRAINT parties_map_url_format
        CHECK (map_url IS NULL OR (char_length(map_url) BETWEEN 9 AND 2000
                                   AND map_url ~ '^https://[^[:space:][:cntrl:]]+$'));

-- Staff notes about a customer or supplier, each with an optional follow-up
-- date. Notes are removed by marking them, never deleted, so the audit trail
-- and the note history stay readable.
CREATE TABLE party_notes (
    id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
    party_id TEXT NOT NULL CONSTRAINT party_notes_party_fk REFERENCES parties(id),
    body TEXT NOT NULL CONSTRAINT party_notes_body_length
        CHECK (char_length(body) BETWEEN 1 AND 2000 AND btrim(body) <> ''),
    follow_up_on DATE CONSTRAINT party_notes_follow_up_range
        CHECK (follow_up_on IS NULL OR follow_up_on BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    done_by_user_id TEXT REFERENCES users(id),
    done_at TIMESTAMPTZ,
    removed_by_user_id TEXT REFERENCES users(id),
    removed_at TIMESTAMPTZ,
    CONSTRAINT party_notes_done_facts CHECK ((done_at IS NULL) = (done_by_user_id IS NULL)),
    CONSTRAINT party_notes_done_needs_follow_up CHECK (done_at IS NULL OR follow_up_on IS NOT NULL),
    CONSTRAINT party_notes_removed_facts CHECK ((removed_at IS NULL) = (removed_by_user_id IS NULL))
);

CREATE INDEX party_notes_party_recent_idx
    ON party_notes (party_id, created_at DESC, id DESC) WHERE removed_at IS NULL;

-- Ordinary SQL guard: no delete or truncate; a removed note never changes;
-- the party, text, author and creation time never change.
CREATE FUNCTION guard_party_note() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed party notes are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id OR NEW.party_id <> OLD.party_id OR NEW.body <> OLD.body
       OR NEW.follow_up_on IS DISTINCT FROM OLD.follow_up_on
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'party note text and identity are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER party_notes_guard
    BEFORE UPDATE OR DELETE ON party_notes
    FOR EACH ROW EXECUTE FUNCTION guard_party_note();

CREATE FUNCTION refuse_party_notes_truncate() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER party_notes_no_truncate
    BEFORE TRUNCATE ON party_notes
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_party_notes_truncate();
