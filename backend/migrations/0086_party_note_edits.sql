-- Editable customer notes (owner request 18 Oct 2026). The author or the owner
-- may correct a note's text or follow-up date. The edit time and editor are
-- kept on the row and every edit is audited; identity, author and creation
-- time still never change, a removed note never changes, and nothing
-- financial reads notes.
ALTER TABLE party_notes
    ADD COLUMN edited_by_user_id TEXT REFERENCES users(id),
    ADD COLUMN edited_at TIMESTAMPTZ,
    ADD CONSTRAINT party_notes_edited_facts
        CHECK ((edited_at IS NULL) = (edited_by_user_id IS NULL));

CREATE OR REPLACE FUNCTION guard_party_note() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'party notes are removed, never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
        RAISE EXCEPTION 'removed party notes are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.id <> OLD.id OR NEW.party_id <> OLD.party_id
       OR NEW.created_by_user_id <> OLD.created_by_user_id
       OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'party note identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF (NEW.body <> OLD.body OR NEW.follow_up_on IS DISTINCT FROM OLD.follow_up_on)
       AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at THEN
        RAISE EXCEPTION 'party note edits must record who edited and when' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
