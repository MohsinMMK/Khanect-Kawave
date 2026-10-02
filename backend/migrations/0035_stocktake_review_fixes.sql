-- Phase 4 stocktake-draft review fixes.
-- Mutation watermark: every stock event gets a monotonic sequence so a sale
-- followed by an equivalent replenishment still marks overlapping snapshots stale.
-- Recount tracking: rebase must not silently clear outstanding recount work.

ALTER TABLE stock_cost_events
    ADD COLUMN event_seq BIGSERIAL UNIQUE;

CREATE INDEX stock_cost_events_location_seq_idx
    ON stock_cost_events (location_id, event_seq);

ALTER TABLE stocktake_sessions
    ADD COLUMN snapshot_max_seq BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN recount_outstanding BOOLEAN NOT NULL DEFAULT FALSE;
