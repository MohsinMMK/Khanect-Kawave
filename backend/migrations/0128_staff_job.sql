-- Staff jobs (business-type program, wave 1.3, 11 December 2026). A job sits
-- on top of the three roles: Manager and Accountant share the accountant
-- role, and Cashier, Waiter and Kitchen share the cashier role. NULL means
-- the role's own job, so no existing person changes and no row is rewritten.
ALTER TABLE users
    ADD COLUMN job TEXT,
    ADD CONSTRAINT users_job_fits_role CHECK (
        job IS NULL
        OR (role = 'accountant' AND job IN ('manager', 'accountant'))
        OR (role = 'cashier' AND job IN ('cashier', 'waiter', 'kitchen'))
    );
