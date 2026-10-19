import { useMemo } from "react"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"

import { fetchCustomerRegister } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { uniquePageRows } from "@/lib/register-state"
import type {
  CustomerBalance,
  CustomerRegisterPage,
  CustomerSort,
  PartyEntityType,
} from "@/lib/types"

/** One server query behind a Customers register view. */
export type CustomerRegisterQuery = {
  archived: boolean
  /** The debounced search text written to the URL. */
  settledSearch: string
  /** Empty means every balance. */
  balance: readonly CustomerBalance[]
  type: PartyEntityType | undefined
  group: string | undefined
  sort: CustomerSort
  limit: number
}

export const CUSTOMER_PAGE_SIZE = 50
export const CUSTOMER_BOARD_PAGE_SIZE = 20

/**
 * Pages of the Customers register for one query. A new sort, filter or
 * search keeps the current rows on screen until its own rows arrive. The key
 * sits under `keys.parties`, so every customer save or posting that refreshes
 * the parties list refreshes the register too.
 */
export function useCustomerRegisterPages(query: CustomerRegisterQuery) {
  const pages = useInfiniteQuery({
    queryKey: keys.customerRegister(JSON.stringify(query)),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    getNextPageParam: (
      lastPage: CustomerRegisterPage,
      all: CustomerRegisterPage[]
    ) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) =>
      fetchCustomerRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          balance: query.balance,
          entity_type: query.type,
          customer_group_id: query.group,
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
    /** Every customer matching the query, across pages. */
    total: pages.data?.pages[0]?.total,
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
}
