import { useMemo } from "react"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"

import { fetchSupplierRegister } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { uniquePageRows } from "@/lib/register-state"
import type { SupplierRegisterPage } from "@/lib/types"

import type { SupplierSort, SupplierType } from "./supplier-search"

/** One server query behind a Suppliers register view. */
export type SupplierRegisterQuery = {
  archived: boolean
  /** The debounced search text written to the URL. */
  settledSearch: string
  type: SupplierType | undefined
  sort: SupplierSort
}

export const SUPPLIER_PAGE_SIZE = 50

/**
 * Pages of the Suppliers register for one query, like Customers: a new sort,
 * filter or search keeps the current rows on screen until its own arrive.
 * The key sits under `keys.parties`, so every party save refreshes it.
 */
export function useSupplierRegisterPages(query: SupplierRegisterQuery) {
  const pages = useInfiniteQuery({
    queryKey: keys.supplierRegister(JSON.stringify(query)),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    getNextPageParam: (
      lastPage: SupplierRegisterPage,
      all: SupplierRegisterPage[]
    ) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchSupplierRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          entity_type: query.type,
          sort: query.sort,
          offset: pageParam,
          limit: SUPPLIER_PAGE_SIZE,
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
