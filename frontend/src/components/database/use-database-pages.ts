import { useMemo } from "react"
import {
  keepPreviousData,
  useInfiniteQuery,
  type QueryKey,
} from "@tanstack/react-query"

/** One offset page of a server register: `{ rows, has_more, total? }`. */
export type DatabasePage<R> = { rows: R[]; has_more: boolean; total?: number }

/**
 * Pages in order, each record once: with offset paging a row that moved
 * between page loads can come back on a later page.
 */
export function databasePageRows<R>(
  pages: readonly { rows: readonly R[] }[] | undefined,
  rowId: (row: R) => string
): R[] {
  const rows = (pages ?? []).flatMap((page) => page.rows)
  return [...new Map(rows.map((row) => [rowId(row), row])).values()]
}

/**
 * Pages of one server query with Load more, for a database register or one
 * board lane. A new sort, filter or search keeps the current rows on screen
 * until its own rows arrive, so the view never blanks between orders.
 * `hasMore` belongs to the query on screen, not the one being replaced.
 */
export function useDatabasePages<R>({
  queryKey,
  rowId,
  enabled = true,
  fetchPage,
}: {
  queryKey: QueryKey
  /** Keep it stable (a module-level function), so rows keep their identity. */
  rowId: (row: R) => string
  enabled?: boolean
  fetchPage: (offset: number, signal: AbortSignal) => Promise<DatabasePage<R>>
}) {
  const pages = useInfiniteQuery({
    queryKey,
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    enabled,
    getNextPageParam: (lastPage: DatabasePage<R>, all: DatabasePage<R>[]) =>
      lastPage.has_more
        ? all.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
  })
  const rows = useMemo(
    () => databasePageRows(pages.data?.pages, rowId),
    [pages.data, rowId]
  )
  return {
    pages,
    rows,
    total: pages.data?.pages[0]?.total ?? rows.length,
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
  }
}

/**
 * One cursor page of a server register (Reports, Stock history, the
 * Console's lists): its rows, the next page's cursor (null at the end), a
 * total when the server knows it, and anything else the first page tells
 * the page about the whole list (`meta`, such as a report's availability).
 */
export type DatabaseCursorPage<R> = {
  rows: R[]
  next: string | null
  total?: number
  meta?: unknown
}

/**
 * `useDatabasePages` for a source that pages by cursor instead of offset.
 * The same contract: the current rows stay on screen until a new query's
 * own rows arrive, and `hasMore` belongs to the query on screen.
 */
export function useDatabaseCursorPages<R>({
  queryKey,
  rowId,
  enabled = true,
  retry,
  fetchPage,
}: {
  queryKey: QueryKey
  rowId: (row: R) => string
  enabled?: boolean
  /** False shows a failure at once (an ended Console session). */
  retry?: boolean
  fetchPage: (
    cursor: string | null,
    signal: AbortSignal
  ) => Promise<DatabaseCursorPage<R>>
}) {
  const pages = useInfiniteQuery({
    queryKey,
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    enabled,
    ...(retry === undefined ? {} : { retry }),
    getNextPageParam: (lastPage: DatabaseCursorPage<R>) =>
      lastPage.next ?? undefined,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
  })
  const rows = useMemo(
    () => databasePageRows(pages.data?.pages, rowId),
    [pages.data, rowId]
  )
  return {
    pages,
    rows,
    total: pages.data?.pages[0]?.total ?? rows.length,
    hasMore: Boolean(pages.hasNextPage) && !pages.isPlaceholderData,
    /** What the first page said about the whole list. */
    meta: pages.data?.pages[0]?.meta,
  }
}
