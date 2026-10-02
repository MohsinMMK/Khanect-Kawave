-- Returns finish pricing snapshots inside their posting transaction. Once the
-- deferred render seal has run, ordinary SQL cannot append/change/remove lines.
CREATE OR REPLACE FUNCTION guard_sealed_document_line()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND EXISTS (
        SELECT 1 FROM document_render_snapshots WHERE document_id=OLD.document_id
    ) THEN
        RAISE EXCEPTION 'issued document lines are immutable';
    END IF;
    IF TG_OP <> 'DELETE' AND EXISTS (
        SELECT 1 FROM document_render_snapshots WHERE document_id=NEW.document_id
    ) THEN
        RAISE EXCEPTION 'issued document lines are immutable';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER document_lines_render_seal BEFORE INSERT OR UPDATE OR DELETE ON document_lines
    FOR EACH ROW EXECUTE FUNCTION guard_sealed_document_line();
