import { fetchCustomerRegister } from "@/lib/api"
import { collectRegisterRows } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import {
  useRegisterPage,
  useRegisterPages,
  type TablePageSize,
} from "@/lib/register-state"
import type {
  CustomerBalance,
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

export const CUSTOMER_BOARD_PAGE_SIZE = 20

/**
 * Pages of the Customers register for one query. The key sits under
 * `keys.parties`, so every customer save or posting that refreshes the
 * parties list refreshes the register too.
 */
export function useCustomerRegisterPages(query: CustomerRegisterQuery) {
  return useRegisterPages({
    queryKey: keys.customerRegister(JSON.stringify(query)),
    fetchPage: (offset, signal) =>
      fetchCustomerRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          balance: query.balance,
          entity_type: query.type,
          customer_group_id: query.group,
          sort: query.sort,
          offset,
          limit: query.limit,
        },
        signal
      ),
  })
}

/**
 * One numbered page of the Customers List for one query (the page and size
 * come from the register; `query.limit` is for the Board's Load more).
 */
export function useCustomerRegisterPage(
  query: Omit<CustomerRegisterQuery, "limit">,
  paging: {
    page: number
    onPageChange: (page: number) => void
    size: TablePageSize
  }
) {
  return useRegisterPage({
    queryKey: keys.customerRegister(JSON.stringify(query)),
    fetchPage: (offset, limit, signal) =>
      fetchCustomerRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          balance: query.balance,
          entity_type: query.type,
          customer_group_id: query.group,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ),
    label: query.archived ? "Archived customers pages" : "Customers pages",
    ...paging,
  })
}

/**
 * Every customer the register's filters match, in 100-row pages up to
 * `limit`, for a download.
 */
export function collectCustomerRows(
  query: Omit<CustomerRegisterQuery, "limit">,
  limit: number
) {
  return collectRegisterRows(
    (offset, pageSize) =>
      fetchCustomerRegister({
        status: query.archived ? "archived" : "active",
        search: query.settledSearch || undefined,
        balance: query.balance,
        entity_type: query.type,
        customer_group_id: query.group,
        sort: query.sort,
        offset,
        limit: pageSize,
      }),
    limit
  )
}
