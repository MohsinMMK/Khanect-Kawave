import { useQuery } from "@tanstack/react-query"

import { fetchSalesWorkPage, fetchSalesWorkSummary } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useRegisterPages } from "@/lib/register-state"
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

/**
 * Pages of the quote register for one query, in the chosen server order.
 * Views that show the same query share the cache entry (List, Cards).
 */
export function useQuotePages(query: QuoteRegisterQuery) {
  return useRegisterPages({
    queryKey: keys.salesWorkPages(
      JSON.stringify({ register: "quotes", ...query })
    ),
    fetchPage: (offset, signal) =>
      fetchSalesWorkPage(
        {
          search: query.settledSearch || undefined,
          kind: query.kind,
          stage: query.stage,
          sort: query.sort,
          offset,
          limit: query.limit,
        },
        signal
      ).then((page) => ({ ...page, rows: page.items })),
  })
}

/** Server counts and totals per stage for the register's search and type. */
export function useQuoteTotals(
  scope: {
    settledSearch: string
    kind: SalesWorkKind | undefined
  },
  /** Only Board and Overview show stage totals. */
  enabled = true
) {
  return useQuery({
    enabled,
    queryKey: keys.salesWorkSummary(JSON.stringify(scope)),
    queryFn: ({ signal }) =>
      fetchSalesWorkSummary(
        { search: scope.settledSearch || undefined, kind: scope.kind },
        signal
      ),
  })
}
