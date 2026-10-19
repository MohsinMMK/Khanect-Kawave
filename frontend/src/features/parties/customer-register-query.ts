import { fetchCustomerRegister } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useRegisterPages } from "@/lib/register-state"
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
