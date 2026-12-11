-- Agents, job permission defaults and notification choices (12 Dec 2026).
-- Nothing financial or stock-related reads these tables. Agents and chats are
-- archived or cleared, never deleted.

-- Agents: the shop's named helpers. The owner (or a person given
-- `agents_manage`) shapes them; nothing they hold posts or changes records.
CREATE TABLE agents (
    id TEXT PRIMARY KEY
        CONSTRAINT agents_id_shape CHECK (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$'),
    name TEXT NOT NULL
        CONSTRAINT agents_name_valid
        CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
    job TEXT NOT NULL DEFAULT ''
        CONSTRAINT agents_job_length CHECK (char_length(job) <= 120),
    colour TEXT NOT NULL
        CONSTRAINT agents_colour_valid CHECK (colour ~ '^#[0-9a-f]{6}$'),
    model TEXT NOT NULL DEFAULT 'balanced'
        CONSTRAINT agents_model_valid CHECK (model IN ('fast', 'balanced', 'thorough')),
    tone TEXT NOT NULL DEFAULT 'friendly'
        CONSTRAINT agents_tone_valid CHECK (tone IN ('friendly', 'short', 'formal')),
    can_read TEXT[] NOT NULL DEFAULT '{}'
        CONSTRAINT agents_can_read_valid
        CHECK (can_read <@ ARRAY['sales', 'stock', 'purchases', 'money', 'team']::TEXT[]
               AND array_position(can_read, NULL) IS NULL),
    instructions TEXT NOT NULL DEFAULT ''
        CONSTRAINT agents_instructions_length CHECK (char_length(instructions) <= 4000),
    always_know TEXT NOT NULL DEFAULT ''
        CONSTRAINT agents_always_know_length CHECK (char_length(always_know) <= 2000),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    position INTEGER NOT NULL DEFAULT 0
        CONSTRAINT agents_position_valid CHECK (position >= 0),
    version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT agents_version_positive CHECK (version >= 1),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_by_user_id TEXT NOT NULL REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    archived_by_user_id TEXT REFERENCES users (id),
    archived_at TIMESTAMPTZ,
    idempotency_key TEXT
        CONSTRAINT agents_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT,
    CONSTRAINT agents_idempotency_facts CHECK ((idempotency_key IS NULL) = (request_hash IS NULL)),
    CONSTRAINT agents_archived_facts CHECK ((archived_at IS NULL) = (archived_by_user_id IS NULL)),
    -- The default agent is always live and switched on.
    CONSTRAINT agents_default_live CHECK (NOT is_default OR (archived_at IS NULL AND enabled))
);

CREATE UNIQUE INDEX agents_author_idempotency_key
    ON agents (created_by_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX agents_live_name ON agents (lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX agents_one_default ON agents (is_default) WHERE is_default;

-- One row: how long chats are kept and which jobs may chat. The owner is
-- always among them.
CREATE TABLE agent_settings (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CONSTRAINT agent_settings_singleton CHECK (singleton),
    keep_days INTEGER
        CONSTRAINT agent_settings_keep_days_valid CHECK (keep_days IS NULL OR keep_days IN (30, 90)),
    allowed_jobs TEXT[] NOT NULL DEFAULT ARRAY['owner', 'manager']::TEXT[]
        CONSTRAINT agent_settings_allowed_jobs_valid
        CHECK (allowed_jobs <@ ARRAY['owner', 'manager', 'accountant', 'cashier', 'waiter',
                                     'kitchen', 'housekeeping']::TEXT[]
               AND 'owner' = ANY (allowed_jobs)),
    version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT agent_settings_version_positive CHECK (version >= 1),
    updated_by_user_id TEXT REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO agent_settings (keep_days) VALUES (90);

-- A person's own chats with an agent. Clearing (by hand or after
-- `keep_days`) marks a chat cleared; nobody reads a cleared chat again.
CREATE TABLE agent_chats (
    id TEXT PRIMARY KEY
        CONSTRAINT agent_chats_id_shape CHECK (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$'),
    agent_id TEXT NOT NULL REFERENCES agents (id),
    user_id TEXT NOT NULL REFERENCES users (id),
    title TEXT NOT NULL
        CONSTRAINT agent_chats_title_valid CHECK (char_length(title) BETWEEN 1 AND 80),
    favourite BOOLEAN NOT NULL DEFAULT FALSE,
    message_count INTEGER NOT NULL DEFAULT 0
        CONSTRAINT agent_chats_message_count_valid CHECK (message_count >= 0),
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    cleared_at TIMESTAMPTZ,
    cleared_by_user_id TEXT REFERENCES users (id),
    idempotency_key TEXT
        CONSTRAINT agent_chats_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT,
    CONSTRAINT agent_chats_idempotency_facts CHECK ((idempotency_key IS NULL) = (request_hash IS NULL))
);
CREATE UNIQUE INDEX agent_chats_author_idempotency_key
    ON agent_chats (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX agent_chats_live_by_person
    ON agent_chats (user_id, last_message_at DESC, id DESC) WHERE cleared_at IS NULL;

CREATE TABLE agent_messages (
    id TEXT PRIMARY KEY
        CONSTRAINT agent_messages_id_shape CHECK (id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$'),
    chat_id TEXT NOT NULL REFERENCES agent_chats (id),
    sequence INTEGER NOT NULL CONSTRAINT agent_messages_sequence_valid CHECK (sequence >= 1),
    role TEXT NOT NULL CONSTRAINT agent_messages_role_valid CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL
        CONSTRAINT agent_messages_text_valid CHECK (char_length(text) BETWEEN 1 AND 4000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    -- On a person's message: the caller's retry key and what it asked.
    idempotency_key TEXT
        CONSTRAINT agent_messages_idempotency_key_length
        CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 80),
    request_hash TEXT,
    CONSTRAINT agent_messages_idempotency_facts CHECK ((idempotency_key IS NULL) = (request_hash IS NULL)),
    CONSTRAINT agent_messages_sequence_unique UNIQUE (chat_id, sequence)
);
CREATE UNIQUE INDEX agent_messages_chat_idempotency_key
    ON agent_messages (chat_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Archived, never deleted: agent identity never changes; a cleared chat
-- stays cleared; messages are written once.
CREATE FUNCTION guard_agent_rows() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'agents and their chats are archived, never deleted' USING ERRCODE = '23514';
    END IF;
    IF TG_TABLE_NAME = 'agent_messages' THEN
        RAISE EXCEPTION 'agent messages are written once' USING ERRCODE = '23514';
    END IF;
    -- Nested checks: a row only has its own table's fields.
    IF TG_TABLE_NAME = 'agents' THEN
        IF NEW.id <> OLD.id
           OR NEW.created_by_user_id <> OLD.created_by_user_id
           OR NEW.created_at <> OLD.created_at
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.request_hash IS DISTINCT FROM OLD.request_hash THEN
            RAISE EXCEPTION 'agent identity is immutable' USING ERRCODE = '23514';
        END IF;
    ELSE
        IF NEW.id <> OLD.id
           OR NEW.user_id <> OLD.user_id
           OR NEW.agent_id <> OLD.agent_id
           OR NEW.created_at <> OLD.created_at
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
           OR OLD.cleared_at IS NOT NULL THEN
            RAISE EXCEPTION 'agent chat identity is immutable and a cleared chat stays cleared'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agents_guard BEFORE UPDATE OR DELETE ON agents
    FOR EACH ROW EXECUTE FUNCTION guard_agent_rows();
CREATE TRIGGER agent_chats_guard BEFORE UPDATE OR DELETE ON agent_chats
    FOR EACH ROW EXECUTE FUNCTION guard_agent_rows();
CREATE TRIGGER agent_messages_guard BEFORE UPDATE OR DELETE ON agent_messages
    FOR EACH ROW EXECUTE FUNCTION guard_agent_rows();

CREATE FUNCTION refuse_agent_rows_truncate() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'agents and their chats are archived, never deleted' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER agents_no_truncate BEFORE TRUNCATE ON agents
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_agent_rows_truncate();
CREATE TRIGGER agent_chats_no_truncate BEFORE TRUNCATE ON agent_chats
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_agent_rows_truncate();
CREATE TRIGGER agent_messages_no_truncate BEFORE TRUNCATE ON agent_messages
    FOR EACH STATEMENT EXECUTE FUNCTION refuse_agent_rows_truncate();

-- Job permission defaults: the owner's own starting permissions for a job,
-- used wherever a person has no personal adjustment for that permission.
-- No rows means the built-in defaults, exactly as before. Keys and jobs are
-- checked by the API; rows a job cannot adjust are ignored, as for people.
CREATE TABLE job_permission_defaults (
    job TEXT NOT NULL
        CONSTRAINT job_permission_defaults_job_valid
        CHECK (job IN ('manager', 'accountant', 'cashier', 'waiter', 'kitchen', 'housekeeping')),
    permission TEXT NOT NULL
        CONSTRAINT job_permission_defaults_permission_length
        CHECK (char_length(permission) BETWEEN 1 AND 64),
    allowed BOOLEAN NOT NULL,
    updated_by TEXT NOT NULL REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (job, permission)
);

CREATE TABLE job_permission_settings (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE
        CONSTRAINT job_permission_settings_singleton CHECK (singleton),
    version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT job_permission_settings_version_positive CHECK (version >= 1),
    updated_by TEXT REFERENCES users (id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO job_permission_settings DEFAULT VALUES;

-- Every adjustment a session applies: a person's own rows, then their job's
-- defaults for permissions they have no row for. Owners ignore both.
CREATE VIEW staff_permission_adjustments AS
SELECT o.user_id, o.permission, o.allowed
FROM staff_permission_overrides o
UNION ALL
SELECT u.id, d.permission, d.allowed
FROM users u
JOIN job_permission_defaults d
  ON d.job = COALESCE(u.job, CASE u.role WHEN 'accountant' THEN 'accountant'
                                         WHEN 'cashier' THEN 'cashier' END)
WHERE NOT EXISTS (
    SELECT 1 FROM staff_permission_overrides o
    WHERE o.user_id = u.id AND o.permission = d.permission
);

-- Notification choices per person. The four 0091 email switches stay the
-- source for the emails that exist (payment received, invoice overdue, quote
-- decided, weekly summary); `channels` holds the rest of the grid.
ALTER TABLE user_notification_preferences
    ADD COLUMN channels JSONB NOT NULL DEFAULT '{}'::JSONB
        CONSTRAINT user_notification_preferences_channels_valid
        CHECK (jsonb_typeof(channels) = 'object'),
    ADD COLUMN preset_in_app TEXT NOT NULL DEFAULT 'everything'
        CONSTRAINT user_notification_preferences_preset_in_app_valid
        CHECK (preset_in_app IN ('everything', 'focused', 'none', 'custom')),
    ADD COLUMN preset_email TEXT NOT NULL DEFAULT 'custom'
        CONSTRAINT user_notification_preferences_preset_email_valid
        CHECK (preset_email IN ('everything', 'focused', 'none', 'custom')),
    ADD COLUMN daily_summary_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN daily_summary_time TEXT NOT NULL DEFAULT '08:00'
        CONSTRAINT user_notification_preferences_daily_time_valid
        CHECK (daily_summary_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    ADD COLUMN quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN quiet_hours_from TEXT NOT NULL DEFAULT '22:00'
        CONSTRAINT user_notification_preferences_quiet_from_valid
        CHECK (quiet_hours_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    ADD COLUMN quiet_hours_to TEXT NOT NULL DEFAULT '07:00'
        CONSTRAINT user_notification_preferences_quiet_to_valid
        CHECK (quiet_hours_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CONSTRAINT user_notification_preferences_version_positive CHECK (version >= 1);
