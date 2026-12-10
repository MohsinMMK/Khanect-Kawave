-- The job an invited person starts with (business-type program, wave 1.3,
-- 11 December 2026). NULL means the invited role's own job, so invitations
-- already sent keep their meaning.
ALTER TABLE kawave_control.invitations
    ADD COLUMN job TEXT,
    ADD CONSTRAINT invitations_job_fits_role CHECK (
        job IS NULL
        OR (canonical_role = 'accountant' AND job IN ('manager', 'accountant'))
        OR (canonical_role = 'cashier' AND job IN ('cashier', 'waiter', 'kitchen'))
    );
