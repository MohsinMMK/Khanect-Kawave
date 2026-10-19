import { fetchSupplierRegister } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { REGISTER_PAGE_SIZE, useRegisterPages } from "@/lib/register-state"

import type { SupplierSort, SupplierType } from "./supplier-search"

/** One server query behind a Suppliers register view. */
export type SupplierRegisterQuery = {
  archived: boolean
  /** The debounced search text written to the URL. */
  settledSearch: string
  type: SupplierType | undefined
  sort: SupplierSort
}

/**
 * Pages of the Suppliers register for one query, like Customers. The key
 * sits under `keys.parties`, so every party save refreshes it.
 */
export function useSupplierRegisterPages(query: SupplierRegisterQuery) {
  return useRegisterPages({
    queryKey: keys.supplierRegister(JSON.stringify(query)),
    fetchPage: (offset, signal) =>
      fetchSupplierRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          entity_type: query.type,
          sort: query.sort,
          offset,
          limit: REGISTER_PAGE_SIZE,
        },
        signal
      ),
  })
}
