-- Reference cost (reserved 0100). An item's usual cost, set by the owner so
-- staff adding or selling an item can see what it costs the shop. Descriptive
-- only: no posting, stock valuation, margin report or sealed document reads
-- it. The books keep using the real cost of each purchase (specific
-- identification for devices, moving weighted average for quantity stock), so
-- every invariant is as before.

ALTER TABLE variants
    ADD COLUMN reference_cost NUMERIC(20, 2),
    ADD CONSTRAINT variants_reference_cost_positive
        CHECK (reference_cost IS NULL OR reference_cost > 0);

-- New money columns follow the shop's minor units (0092).
SELECT align_money_columns();
