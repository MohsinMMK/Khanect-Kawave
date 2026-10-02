-- Lane A: permit multiple admin actor projections in MANAGED schemas only.
-- The legacy single-shop rule allows exactly one users.role='owner' row via
-- the partial unique index `users_one_owner`. Coequal business admins
-- (canonical membership role 'admin', domain alias 'owner') require several
-- owner-alias actor rows per managed schema.
--
-- The guard below drops the index ONLY inside a registered managed schema
-- (resolved through the qualified control registry, visible from any
-- search_path). The legacy public business keeps the singleton-owner index:
-- legacy first-owner-only creation is still enforced by create_owner()
-- (advisory lock + COUNT(*) check) and the unchanged CLI/domain rules.
-- The provisioner additionally issues an explicit DROP INDEX in the tenant
-- schema after migration as belt-and-suspenders.

DO $$
BEGIN
    IF to_regclass('kawave_control.businesses') IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM kawave_control.businesses
           WHERE schema_name = current_schema()
       ) THEN
        DROP INDEX IF EXISTS users_one_owner;
    END IF;
END
$$;
