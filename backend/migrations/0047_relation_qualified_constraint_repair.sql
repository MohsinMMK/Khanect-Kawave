-- Lane A: relation-qualified repair for 0039's legacy-budget constraint.
-- 0039 checks the constraint name GLOBALLY (pg_constraint by conname), so a
-- second business schema would wrongly skip creating its own local CHECK.
-- This repair is relation-scoped via conrelid and therefore safe to apply
-- once per schema (legacy public + every managed tenant schema).
-- Historical migration checksums are preserved; nothing earlier is edited.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'inventory_transfer_lines'::regclass
          AND conname = 'inventory_transfer_lines_legacy_remaining_valid'
    ) THEN
        ALTER TABLE inventory_transfer_lines
            ADD CONSTRAINT inventory_transfer_lines_legacy_remaining_valid
            CHECK (lot_legacy_remaining >= 0);
    END IF;
END
$$;
