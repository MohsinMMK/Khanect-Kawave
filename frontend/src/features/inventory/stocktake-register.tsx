import { StatusDot } from "@/components/register-cells"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import { stocktakeState } from "./stocktake-register-model"

/**
 * The Stock counts register's status dot. Its views, sort and column ids
 * live in stocktake-register-model.ts and its columns in
 * stocktake-register-columns.tsx. The count's sheet lives in
 * stocktake-browser.tsx; counting and applying stay in
 * stocktakes-workspace.tsx.
 */

/** A stock count's state as a register dot. */
export function StocktakeStatus({
  session,
}: {
  session: StocktakeSummary | StocktakeSession
}) {
  const state = stocktakeState(session)
  return <StatusDot tone={state.tone}>{state.label}</StatusDot>
}
