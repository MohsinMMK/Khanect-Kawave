-- Customer and supplier profile pictures (owner request 18 Oct 2026). The
-- browser shrinks and compresses the picture before upload, so one small
-- image is kept per party, apart from the parties row so lists never load
-- it. Replacing or removing a picture is audited; nothing financial reads it.
CREATE TABLE party_avatars (
    party_id TEXT PRIMARY KEY REFERENCES parties (id) ON DELETE CASCADE,
    bytes BYTEA NOT NULL CONSTRAINT party_avatars_size_valid
        CHECK (octet_length(bytes) BETWEEN 1 AND 131072),
    mime TEXT NOT NULL CONSTRAINT party_avatars_mime_valid
        CHECK (mime IN ('image/png', 'image/webp', 'image/jpeg')),
    sha256 TEXT NOT NULL CONSTRAINT party_avatars_sha256_valid
        CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id)
);
