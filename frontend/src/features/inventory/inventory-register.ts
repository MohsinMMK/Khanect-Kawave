import { useState } from "react"

import type { SortDirection } from "@/components/register-display-menu"

/**
 * Register state for the Inventory pages (stock counts, transfers, stock
 * corrections, batches): the route's search params when the page is
 * routed, local state otherwise (tests and embeds), the search match and a
 * client sort for registers whose API returns every row at once. Columns
 * and URL sort values are shared (`@/lib/register-state`).
 */

/** Search params from the route when given, else the page's own state. */
export function useInventorySearch<S extends object>(
  search: S | undefined,
  onSearchChange: ((patch: Partial<S>) => void) | undefined
): [S, (patch: Partial<S>) => void] {
  const [local, setLocal] = useState<S>(() => ({}) as S)
  if (search && onSearchChange) return [search, onSearchChange]
  return [local, (patch) => setLocal((current) => ({ ...current, ...patch }))]
}

/** True when any of `values` contains the search text, ignoring case. */
export function matchesSearch(
  query: string,
  values: readonly (string | null | undefined)[]
): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return true
  return values.some((value) => value?.toLocaleLowerCase().includes(needle))
}

/**
 * Sorts rows on the client: numbers by value, text by locale, blanks last
 * in either direction. Ties keep their server order.
 */
export function sortRows<T>(
  rows: readonly T[],
  direction: SortDirection,
  value: (row: T) => string | number | null | undefined
): T[] {
  const factor = direction === "asc" ? 1 : -1
  return rows
    .map((row, index) => ({ row, index, value: value(row) }))
    .sort((a, b) => {
      const blankA = a.value === null || a.value === undefined || a.value === ""
      const blankB = b.value === null || b.value === undefined || b.value === ""
      if (blankA || blankB)
        return blankA === blankB ? a.index - b.index : blankA ? 1 : -1
      const compared =
        typeof a.value === "number" && typeof b.value === "number"
          ? a.value - b.value
          : String(a.value).localeCompare(String(b.value), undefined, {
              numeric: true,
            })
      return compared === 0 ? a.index - b.index : compared * factor
    })
    .map((item) => item.row)
}
