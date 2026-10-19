import { useMemo } from "react"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"

import { fetchDocumentPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { uniquePageRows } from "@/lib/register-state"
import type { DocumentPage, RegisterSort } from "@/lib/types"
import type { InvoicePaymentFilter } from "./invoice-search"

/** One server query behind a register view. */
export type RegisterQuery = {
  scope: "sale" | "sale_return"
  /** The debounced search text written to the URL. */
  settledSearch: string
  /** Qatar business date when the Today filter is on. */
  today: string | undefined
  /** Empty means every payment state. */
  payment: readonly InvoicePaymentFilter[]
  sort: RegisterSort
  limit: number
}

export const REGISTER_PAGE_SIZE = 50

/**
 * Pages of the invoice or return register for one query. Views that show
 * the same query share the cache entry (List, Cards). A new sort, filter or
 * search keeps the current rows on screen until its own rows arrive, so the
 * table never blanks to a loading state between orders.
 */
export function useRegisterPages(query: RegisterQuery) {
  const pages = useInfiniteQuery({
    queryKey: keys.documentPages(
      JSON.stringify({ register: "invoices", ...query })
    ),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    getNextPageParam: (lastPage: DocumentPage, all: DocumentPage[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchDocumentPage(
        {
          scope: query.scope,
          search: query.settledSearch || undefined,
          date_from: query.today,
          date_to: query.today,
          payment_state: query.scope === "sale" ? query.payment : undefined,
          sort: query.sort,
          offset: pageParam,
          limit: query.limit,
        },
        signal
      ),
  })
  const rows = useMemo(() => uniquePageRows(pages.data?.pages), [pages.data])
  // Load more belongs to the query on screen, not the one being replaced.
  return {
    pages,
    rows,
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
}
