-- Retain actor ID and captured display identity after membership/user removal.
-- Legacy names are unknown; never backfill a current username as historical.
ALTER TABLE audit_events DROP CONSTRAINT audit_events_actor_user_id_fkey;
ALTER TABLE audit_events ADD COLUMN actor_snapshot JSONB NOT NULL
    DEFAULT '{"provenance":"legacy_unknown"}'::jsonb;

CREATE OR REPLACE FUNCTION capture_audit_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.actor_snapshot := COALESCE((SELECT jsonb_build_object(
        'provenance','recorded_at_event','user_id',u.id,'username',u.username,'role',u.role)
        FROM users u WHERE u.id=NEW.actor_user_id),
        jsonb_build_object('provenance','unavailable','user_id',NEW.actor_user_id));
    RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_capture_actor BEFORE INSERT ON audit_events
    FOR EACH ROW EXECUTE FUNCTION capture_audit_actor();
CREATE TRIGGER audit_events_immutable BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION forbid_ledger_mutation();
