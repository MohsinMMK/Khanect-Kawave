import type { StatusTone } from "@/lib/status-tones"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import { isStocktakeApproved } from "./stocktake-state"

/**
 * The Stock counts register's states and names. Its views, columns and
 * filters are in `stocktake-database.tsx`.
 */

type StocktakeState = { label: string; tone: StatusTone }

/** The states a count passes through, by the key the filter and board use. */
export const STOCKTAKE_STATES: readonly (StocktakeState & {
  key: "draft" | "out_of_date" | "applied"
})[] = [
  { key: "draft", label: "Draft", tone: "muted" },
  { key: "out_of_date", label: "Out of date", tone: "destructive" },
  { key: "applied", label: "Applied", tone: "success" },
]

/** Applied, Out of date or Draft, in that order of weight. */
export function stocktakeState(
  session: StocktakeSummary | StocktakeSession
): StocktakeState {
  const key = stocktakeStateKey(session)
  return (
    STOCKTAKE_STATES.find((state) => state.key === key) ?? {
      label: session.status,
      tone: "muted",
    }
  )
}

/** The state as the register's Status filter and board name it. */
export function stocktakeStateKey(
  session: StocktakeSummary | StocktakeSession
): string {
  if (isStocktakeApproved(session)) return "applied"
  if (session.stale) return "out_of_date"
  return session.status
}

/** The count's name: its note, or "Stock count" when it has none. */
export function stocktakeName(session: { note: string }) {
  return session.note.trim() || "Stock count"
}
