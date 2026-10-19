import { useMemo } from "react"

import type { RecordsTableColumnMenu } from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import type {
  RegisterColumnOption,
  SortDirection,
} from "@/components/register-display-menu"
import {
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"

/**
 * Column and sort state shared by the registers on the Customers standard
 * (Inventory, Money and Trade-ins): stored column choices with the
 * "hidden" undo toast, and sort values kept in the URL.
 */

/**
 * Rows in order, each record once: with offset paging a row that moved
 * between page loads can come back on a later page.
 */
export function uniqueRows<R extends { id: string }>(rows: readonly R[]): R[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}

/** Offset pages' rows in order, each record once (see `uniqueRows`). */
export function uniquePageRows<R extends { id: string }>(
  pages: readonly { rows: readonly R[] }[] | undefined
): R[] {
  return uniqueRows((pages ?? []).flatMap((page) => page.rows))
}

/**
 * The viewer's shown List columns (stored order minus stored hidden ones)
 * and the column header menu: sort, move, and hide with a Show again undo.
 */
export function useRegisterColumns<C extends string, O extends C>({
  storageKey,
  ids,
  optional,
  defaultHidden = [],
  onSort,
}: {
  /** For example "kawave.transfers"; ".hidden-columns" and ".column-order" are added. */
  storageKey: string
  /** Every column id in its default order (a module constant). */
  ids: readonly C[]
  /** The columns the viewer may hide (a module constant). */
  optional: readonly RegisterColumnOption<O>[]
  /** Hidden until the viewer first chooses (a module constant). */
  defaultHidden?: readonly O[]
  onSort?: (key: string, direction: SortDirection | null) => void
}) {
  const optionalIds = useMemo(
    () => optional.map((column) => column.id),
    [optional]
  )
  const { hidden, toggle } = useStoredHiddenColumns<O>(
    `${storageKey}.hidden-columns`,
    optionalIds,
    defaultHidden
  )
  const { order, move } = useStoredColumnOrder<C>(
    `${storageKey}.column-order`,
    ids
  )
  const shownIds = useMemo(
    () => order.filter((id) => !(hidden as readonly string[]).includes(id)),
    [order, hidden]
  )
  const menu: RecordsTableColumnMenu = {
    onSort: (key, direction) => onSort?.(key, direction),
    onMove: (id, offset) => move(id as C, offset, shownIds),
    onHide: (id) => {
      const column = id as O
      toggle(column, false)
      announceHiddenColumn(
        optional.find((item) => item.id === column)?.label ?? "Column",
        () => toggle(column, true)
      )
    },
  }
  return { hidden, toggle, shownIds, menu }
}

/** A sort value kept in the URL, such as `date_desc`. */
export type RegisterSort<K extends string> = `${K}_${SortDirection}`

/** Splits `date_desc` into its key and direction, falling back to `fallback`. */
export function readSort<K extends string>(
  value: string | undefined,
  keys: readonly K[],
  fallback: RegisterSort<K>
): { key: K; direction: SortDirection } {
  const pick = (sort: string) => {
    const cut = sort.lastIndexOf("_")
    const key = sort.slice(0, cut) as K
    const direction = sort.slice(cut + 1)
    return keys.includes(key) && (direction === "asc" || direction === "desc")
      ? { key, direction: direction as SortDirection }
      : null
  }
  return (value ? pick(value) : null) ?? pick(fallback)!
}

/** Every `key_asc` / `key_desc` pair, for a route's `validateSearch`. */
export function sortValues<K extends string>(
  keys: readonly K[]
): RegisterSort<K>[] {
  return keys.flatMap((key) => [
    `${key}_asc` as RegisterSort<K>,
    `${key}_desc` as RegisterSort<K>,
  ])
}
