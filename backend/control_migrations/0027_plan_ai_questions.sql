-- AI questions in a shop's plan (`docs/specs/ai.md`, Questions in the shop's
-- plan; owner decision of 17 December 2026).
--
-- A plan includes a number of questions a month on Kawave's key. 0 means
-- none. Unlike the limits beside it there is no "no limit", because every
-- answer costs Kawave. Every plan that exists starts at 0, so nothing
-- changes until an operator types a number.
ALTER TABLE kawave_control.console_plans
    ADD COLUMN ai_questions_per_month INTEGER NOT NULL DEFAULT 0
        CONSTRAINT console_plans_ai_questions_valid
        CHECK (ai_questions_per_month BETWEEN 0 AND 100000);

-- A month of included questions is an allowance like the others, written when
-- the first one is taken. Nobody paid for it or gave it. Its number is the
-- plan's when a question was last taken; the plan in force decides.
ALTER TABLE kawave_control.ai_allowances
    DROP CONSTRAINT ai_allowances_source_valid,
    DROP CONSTRAINT ai_allowances_source_shape,
    ADD CONSTRAINT ai_allowances_source_valid
        CHECK (source IN ('plan', 'extra', 'gift', 'included')),
    ADD CONSTRAINT ai_allowances_source_shape CHECK (
        (source = 'plan' AND payment_id IS NOT NULL AND first_start IS NOT NULL
         AND month_no IS NOT NULL)
        OR (source = 'extra' AND payment_id IS NOT NULL AND first_start IS NULL
            AND month_no IS NULL)
        OR (source = 'gift' AND payment_id IS NULL AND operator_id IS NOT NULL
            AND first_start IS NULL AND month_no IS NULL)
        OR (source = 'included' AND payment_id IS NULL AND operator_id IS NULL
            AND first_start IS NULL AND month_no IS NULL AND cancelled_at IS NULL)
    );

CREATE UNIQUE INDEX ai_allowances_included_month
    ON kawave_control.ai_allowances (business_id, starts_at) WHERE source = 'included';
