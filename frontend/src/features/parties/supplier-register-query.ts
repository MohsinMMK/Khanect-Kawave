import { fetchSupplierRegister } from "@/lib/api"
import { collectRegisterRows } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import { useRegisterPage, type TablePageSize } from "@/lib/register-state"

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
 * One numbered page of the Suppliers List for one query. The key sits under
 * `keys.parties`, so every party save refreshes it.
 */
export function useSupplierRegisterPage(
  query: SupplierRegisterQuery,
  paging: {
    page: number
    onPageChange: (page: number) => void
    size: TablePageSize
  }
) {
  return useRegisterPage({
    queryKey: keys.supplierRegister(JSON.stringify(query)),
    fetchPage: (offset, limit, signal) =>
      fetchSupplierRegister(
        {
          status: query.archived ? "archived" : "active",
          search: query.settledSearch || undefined,
          entity_type: query.type,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ),
    label: query.archived ? "Archived suppliers pages" : "Suppliers pages",
    ...paging,
  })
}

/**
 * Every supplier the register's filters match, in 100-row pages up to
 * `limit`, for a download.
 */
export function collectSupplierRows(
  query: SupplierRegisterQuery,
  limit: number
) {
  return collectRegisterRows(
    (offset, pageSize) =>
      fetchSupplierRegister({
        status: query.archived ? "archived" : "active",
        search: query.settledSearch || undefined,
        entity_type: query.type,
        sort: query.sort,
        offset,
        limit: pageSize,
      }),
    limit
  )
}
