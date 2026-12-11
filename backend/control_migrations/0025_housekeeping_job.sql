-- People can be invited to the Housekeeping job (business-type program, wave
-- 6.3, 11 December 2026; business migration 0135).
ALTER TABLE kawave_control.invitations
    DROP CONSTRAINT invitations_job_fits_role,
    ADD CONSTRAINT invitations_job_fits_role CHECK (
        job IS NULL
        OR (canonical_role = 'accountant' AND job IN ('manager', 'accountant'))
        OR (canonical_role = 'cashier' AND job IN ('cashier', 'waiter', 'kitchen', 'housekeeping'))
    );
