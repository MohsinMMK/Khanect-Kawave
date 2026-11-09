-- Onboarding marks (reserved 0098). One row per person and onboarding step
-- they have seen or dismissed: the welcome, the spotlight tour and one-time
-- how-to notes. Descriptive only; nothing financial or stock-related reads it,
-- so every invariant and sealed document is as before. Removing a person's
-- rows shows their onboarding again ("Show tips again" in Settings).

CREATE TABLE user_onboarding_marks (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    mark TEXT NOT NULL,
    seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, mark),
    CONSTRAINT user_onboarding_marks_mark_valid
        CHECK (mark ~ '^[a-z][a-z0-9.-]{0,63}$')
);
