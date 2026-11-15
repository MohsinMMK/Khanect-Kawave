import { fetchSupplierRegister } from "@/lib/api"
import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"
import { keys } from "@/lib/query-keys"
import type { SupplierSort } from "@/lib/types"

import type { SupplierType } from "./supplier-search"

/** One server query behind a Suppliers register view. */
export type SupplierRegisterQuery = {
  archived: boolean
  /** The view picks Active or Archived; a Status board keeps to it. */
  statusChosen: boolean
  /** The debounced search text written to the URL. */
  settledSearch: string
  type: SupplierType | undefined
  sort: SupplierSort
  /** The view's rules on the shop's own properties the server applies. */
  cpFilters: readonly CustomPropertyFilter[]
  /** A first sort key on one of the shop's own properties. */
  cpSort: CustomPropertySort | null
}

export const SUPPLIER_BOARD_PAGE_SIZE = 20

/**
 * The cache key of one Suppliers query and page size. It sits under
 * `keys.parties`, so every party save refreshes it.
 */
export function supplierRegisterKey(
  query: SupplierRegisterQuery,
  limit: number
) {
  return keys.supplierRegister(JSON.stringify({ ...query, limit }))
}

/**
 * One offset page of the Suppliers register (docs/api.md "Suppliers
 * register"), with the custom property filters and sort beside the
 * register's own.
 */
export function fetchSupplierPage(
  query: SupplierRegisterQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  return fetchSupplierRegister(
    {
      status: query.archived ? "archived" : "active",
      search: query.settledSearch,
      entity_type: query.type,
      sort: query.sort,
      offset,
      limit,
      cp_filters: query.cpFilters,
      cp_sort: query.cpSort,
    },
    signal
  )
}
