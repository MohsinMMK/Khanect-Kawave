import { fetchCustomerRegister } from "@/lib/api"
import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"
import { keys } from "@/lib/query-keys"
import type {
  CustomerBalance,
  CustomerSort,
  PartyEntityType,
} from "@/lib/types"

/** One server query behind a Customers register view. */
export type CustomerRegisterQuery = {
  archived: boolean
  /** The view picks Active or Archived; a Status board keeps to it. */
  statusChosen: boolean
  /** The debounced search text written to the URL. */
  settledSearch: string
  /** Empty means every balance. */
  balance: readonly CustomerBalance[]
  type: PartyEntityType | undefined
  group: string | undefined
  sort: CustomerSort
  /** The view's rules on the shop's own properties the server applies. */
  cpFilters: readonly CustomPropertyFilter[]
  /** A first sort key on one of the shop's own properties. */
  cpSort: CustomPropertySort | null
}

export const CUSTOMER_BOARD_PAGE_SIZE = 20

/**
 * The cache key of one Customers query and page size. It sits under
 * `keys.parties`, so every customer save or posting that refreshes the
 * parties list refreshes the register too.
 */
export function customerRegisterKey(
  query: CustomerRegisterQuery,
  limit: number
) {
  return keys.customerRegister(JSON.stringify({ ...query, limit }))
}

/**
 * One offset page of the Customers register (docs/api.md "Customers
 * register"), with the custom property filters and sort beside the
 * register's own.
 */
export function fetchCustomerPage(
  query: CustomerRegisterQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchCustomerRegister(
    {
      status: query.archived ? "archived" : "active",
      search: query.settledSearch,
      balance: query.balance,
      entity_type: query.type,
      customer_group_id: query.group,
      sort: query.sort,
      offset,
      limit,
      cp_filters: query.cpFilters,
      cp_sort: query.cpSort,
    },
    signal
  )
}
