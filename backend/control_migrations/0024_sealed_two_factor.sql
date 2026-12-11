-- Sealed two-factor secrets (business-type program, wave 5.2, 11 December
-- 2026). The server seals a secret with KHANECT_TWO_FACTOR_KEY and saves it as
-- `v1:` plus base64url. Secrets saved before the key was set stay readable.
ALTER TABLE kawave_control.identity_two_factor
    DROP CONSTRAINT identity_two_factor_secret_valid,
    ADD CONSTRAINT identity_two_factor_secret_valid CHECK (
        secret ~ '^([A-Z2-7]{32}|v1:[A-Za-z0-9_-]{60,200})$'
    );
