import type { SalesWorkKind, SalesWorkSort, SalesWorkStage } from "@/lib/types"

/** One server query behind a quote register view. */
export type QuoteRegisterQuery = {
  /** The debounced search text written to the URL. */
  settledSearch: string
  kind: SalesWorkKind | undefined
  stage: SalesWorkStage | undefined
  sort: SalesWorkSort
  limit: number
}
