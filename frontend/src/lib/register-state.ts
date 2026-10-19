import { useMemo } from "react"
import {
  keepPreviousData,
  useInfiniteQuery,
  type QueryKey,
} from "@tanstack/react-query"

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
 * Paging, column and sort state shared by the registers on the Customers
 * standard: server pages with Load more, stored column choices with the
 * "hidden" undo toast, and sort values kept in the URL.
 */

/** Rows per server page. */
export const REGISTER_PAGE_SIZE = 50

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

/** One offset page of a register. */
export type RegisterPage<R> = { rows: R[]; has_more: boolean; total?: number }

/**
 * Pages of one register query with Load more. A new sort, filter or search
 * keeps the current rows on screen until its own rows arrive (unless
 * `keepRows` is false), so the table never blanks between orders. Each
 * register keeps its own query key, so the refreshes that reach it today
 * still do.
 */
export function useRegisterPages<R extends { id: string }>({
  queryKey,
  enabled = true,
  keepRows = true,
  fetchPage,
}: {
  queryKey: QueryKey
  enabled?: boolean
  keepRows?: boolean
  fetchPage: (offset: number, signal: AbortSignal) => Promise<RegisterPage<R>>
}) {
  const pages = useInfiniteQuery({
    queryKey,
    placeholderData: keepRows ? keepPreviousData : undefined,
    initialPageParam: 0,
    enabled,
    getNextPageParam: (lastPage: RegisterPage<R>, all: RegisterPage<R>[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
  })
  const rows = useMemo(() => uniquePageRows(pages.data?.pages), [pages.data])
  return {
    pages,
    rows,
    total: pages.data?.pages[0]?.total ?? rows.length,
    // Load more belongs to the query on screen, not the one being replaced.
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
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

/** A valid sort value as `RecordsTable` reads it: its key and direction. */
export function splitSort<K extends string>(
  sort: RegisterSort<K>
): { key: K; direction: SortDirection } {
  const cut = sort.lastIndexOf("_")
  const direction = sort.slice(cut + 1) as SortDirection
  return { key: sort.slice(0, cut) as K, direction }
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
