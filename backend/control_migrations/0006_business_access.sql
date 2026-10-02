-- Canonical invitations and safe command receipts. Tokens remain hash-only;
-- only the separately encrypted outbox may retain a short-lived raw link.
CREATE TABLE kawave_control.invitations (
    invitation_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses(business_id),
    recipient_identity_id TEXT NOT NULL REFERENCES kawave_control.identities(identity_id),
    email_normalized TEXT NOT NULL,
    canonical_role TEXT NOT NULL CHECK(canonical_role IN ('admin','accountant','cashier')),
    issued_by_identity_id TEXT NOT NULL REFERENCES kawave_control.identities(identity_id),
    issued_by_membership_version INTEGER NOT NULL CHECK(issued_by_membership_version>=1),
    recipient_credential_version INTEGER NOT NULL CHECK(recipient_credential_version>=1),
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','revoked','accepted')),
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    accepted_at TIMESTAMPTZ,
    CHECK(email_normalized=lower(btrim(email_normalized))),
    CHECK(token_hash ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX invitations_pending_recipient ON kawave_control.invitations(business_id,recipient_identity_id) WHERE status='pending';
CREATE TABLE kawave_control.membership_commands (
    business_id TEXT NOT NULL REFERENCES kawave_control.businesses(business_id),
    identity_id TEXT NOT NULL REFERENCES kawave_control.identities(identity_id),
    operation TEXT NOT NULL,
    request_key TEXT NOT NULL CHECK(char_length(request_key) BETWEEN 1 AND 80),
    request_hash TEXT NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(business_id,identity_id,operation,request_key)
);
