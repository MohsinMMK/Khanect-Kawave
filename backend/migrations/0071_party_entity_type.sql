-- Coordinator reserved 0071 exclusively to S2 on 2 October 2026.
-- No default/backfill or historical document write. NULL is legacy/explicit unknown.
ALTER TABLE parties ADD COLUMN entity_type TEXT
    CONSTRAINT parties_entity_type_valid CHECK (entity_type IN ('person', 'company'));
