import { useMemo } from "react"
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query"

import { fetchSalesWorkPage, fetchSalesWorkSummary } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { uniqueRows } from "@/lib/register-state"
import type {
  SalesWorkKind,
  SalesWorkPage,
  SalesWorkSort,
  SalesWorkStage,
} from "@/lib/types"

/** One server query behind a quote register view. */
export type QuoteRegisterQuery = {
  /** The debounced search text written to the URL. */
  settledSearch: string
  kind: SalesWorkKind | undefined
  stage: SalesWorkStage | undefined
  sort: SalesWorkSort
  limit: number
}

export const QUOTE_PAGE_SIZE = 50

/**
 * Pages of the quote register for one query, in the chosen server order.
 * Views that show the same query share the cache entry (List, Cards). A new
 * sort, filter or search keeps the current rows on screen until its own rows
 * arrive.
 */
export function useQuotePages(query: QuoteRegisterQuery) {
  const pages = useInfiniteQuery({
    queryKey: keys.salesWorkPages(
      JSON.stringify({ register: "quotes", ...query })
    ),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    getNextPageParam: (lastPage: SalesWorkPage, all: SalesWorkPage[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.items.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchSalesWorkPage(
        {
          search: query.settledSearch || undefined,
          kind: query.kind,
          stage: query.stage,
          sort: query.sort,
          offset: pageParam,
          limit: query.limit,
        },
        signal
      ),
  })
  const rows = useMemo(
    () => uniqueRows(pages.data?.pages.flatMap((page) => page.items) ?? []),
    [pages.data]
  )
  // Load more belongs to the query on screen, not the one being replaced.
  return {
    pages,
    rows,
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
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
