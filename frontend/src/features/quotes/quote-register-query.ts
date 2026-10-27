import { useQuery } from "@tanstack/react-query"

import { fetchSalesWorkPage, fetchSalesWorkSummary } from "@/lib/api"
import { collectRegisterRows } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import {
  useRegisterPage,
  useRegisterPages,
  type TablePageSize,
} from "@/lib/register-state"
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

/** One numbered page of the quote List for one query, in the chosen server order. */
export function useQuotePage(
  query: Omit<QuoteRegisterQuery, "limit">,
  paging: {
    page: number
    onPageChange: (page: number) => void
    size: TablePageSize
  }
) {
  return useRegisterPage({
    queryKey: keys.salesWorkPages(
      JSON.stringify({ register: "quotes", ...query })
    ),
    fetchPage: (offset, limit, signal) =>
      fetchSalesWorkPage(
        {
          search: query.settledSearch || undefined,
          kind: query.kind,
          stage: query.stage,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ).then((page) => ({ ...page, rows: page.items })),
    label: "Quote pages",
    ...paging,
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

/**
 * Every quote the register's filters match, in 100-row pages up to `limit`,
 * for a download.
 */
export function collectQuoteRows(
  query: Omit<QuoteRegisterQuery, "limit">,
  limit: number
) {
  return collectRegisterRows(
    (offset, pageSize) =>
      fetchSalesWorkPage({
        search: query.settledSearch || undefined,
        kind: query.kind,
        stage: query.stage,
        sort: query.sort,
        offset,
        limit: pageSize,
      }).then((page) => ({ ...page, rows: page.items })),
    limit
  )
}
