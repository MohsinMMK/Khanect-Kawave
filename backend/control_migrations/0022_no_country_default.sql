-- No Qatar default (owner decision O17, 22 Oct 2026, `docs/product.md`):
-- shops come from any country, so the control plane stores no country,
-- zone or currency default. 0013 gave `console_operators.time_zone` the
-- default 'Asia/Qatar'; every insert now names the zone (the
-- `khanect-console` command uses UTC, an invitation the inviting
-- operator's zone). Only the default goes: no existing row changes, and
-- an operator keeps the zone they have.

ALTER TABLE kawave_control.console_operators
    ALTER COLUMN time_zone DROP DEFAULT;
