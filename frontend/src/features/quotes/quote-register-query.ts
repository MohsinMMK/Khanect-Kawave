import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"
import type { SalesWorkKind, SalesWorkSort, SalesWorkStage } from "@/lib/types"

/** One server query behind a quote register view. */
export type QuoteRegisterQuery = {
  /** The debounced search text written to the URL. */
  settledSearch: string
  kind: SalesWorkKind | undefined
  stage: SalesWorkStage | undefined
  sort: SalesWorkSort
  /** The view's rules on the shop's own properties the server applies. */
  cpFilters: readonly CustomPropertyFilter[]
  /** A first sort key on one of the shop's own properties. */
  cpSort: CustomPropertySort | null
  limit: number
}
