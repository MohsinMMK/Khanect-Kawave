import { useMemo, useState } from "react"
import {
  hashKey,
  useQueries,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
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

/** Where a page starts: an offset, or a cursor (null for the first page). */
type PageStart = number | string | null

/**
 * The cache key of one page of a register query. Each page is cached on its
 * own under the query's key, so the saves that refresh the query (by that
 * key or a prefix of it) refresh every page on screen, and opening the
 * query again reads its first page only.
 */
export function databasePageKey(
  queryKey: QueryKey,
  start: PageStart
): QueryKey {
  return [...queryKey, "page", start]
}

/**
 * The pages one cached query holds: a register page (`databasePageKey`), or
 * every page of an infinite query another screen keeps under the same
 * prefix.
 */
export function cachedPages<Page>(
  data: Page | InfiniteData<Page> | undefined
): Page[] {
  if (!data || typeof data !== "object") return []
  const infinite = data as InfiniteData<Page>
  return Array.isArray(infinite.pages) ? infinite.pages : [data as Page]
}

/** What the pages on screen say, in the shape the registers read. */
export type DatabasePagesStatus = {
  /** The first page has not loaded and nothing is held on screen. */
  isPending: boolean
  isError: boolean
  error: Error | null
  isFetching: boolean
  /** The replaced query's rows stay on screen until this one's arrive. */
  isPlaceholderData: boolean
  isFetchingNextPage: boolean
  /** Load more failed; the loaded rows stay. */
  isFetchNextPageError: boolean
  hasNextPage: boolean
  /** Loads the next page, or retries a failed Load more. */
  fetchNextPage: () => Promise<unknown>
  /** Reloads the pages that failed, or the first page when none did. */
  refetch: () => Promise<unknown>
}

type Paging<Page> = {
  /** `hashKey` of the query on screen. */
  scope: string
  key: QueryKey
  /** Pages asked for; Load more adds one. */
  wanted: number
  /** The pages the replaced query showed, held until this one's first. */
  held: readonly Page[]
}

type PagesSummary<Page> = {
  /** Each page's data in order; only the last can still be loading. */
  data: (Page | undefined)[]
  pending: boolean
  fetching: boolean
  error: Error | null
  /** A later page that failed before it loaded, or -1. */
  moreFailedAt: number
  fetchingMore: boolean
}

/**
 * One summary of the page queries. A module-level function, so useQueries
 * re-runs it only when a page changes and the summary keeps its identity
 * (and the rows theirs) between renders.
 */
function summarizePages<Page>(
  results: readonly UseQueryResult<Page, Error>[]
): PagesSummary<Page> {
  const failed = results.find((result) => result.isError)
  return {
    data: results.map((result) => result.data),
    pending: results[0]?.isPending ?? true,
    fetching: results.some((result) => result.isFetching),
    error: failed?.error ?? null,
    moreFailedAt: results.findIndex(
      (result, at) => at > 0 && result.isError && result.data === undefined
    ),
    fetchingMore: results.some(
      (result, at) => at > 0 && result.data === undefined && result.isFetching
    ),
  }
}

/**
 * The starts of the pages to show, from the cache: the next page's start is
 * only known once the page before it is in.
 */
function pageStarts<
  Page extends { rows: readonly unknown[] },
  P extends PageStart,
>(
  client: QueryClient,
  key: QueryKey,
  wanted: number,
  first: P,
  next: (page: Page, loaded: number) => P | undefined
): { starts: P[]; loaded: Page[] } {
  const starts: P[] = []
  const loaded: Page[] = []
  let start: P | undefined = first
  let rows = 0
  while (start !== undefined && starts.length < Math.max(1, wanted)) {
    starts.push(start)
    const data: Page | undefined = client.getQueryData<Page>(
      databasePageKey(key, start)
    )
    if (data === undefined) break
    loaded.push(data)
    rows += data.rows.length
    start = next(data, rows)
  }
  return { starts, loaded }
}

/**
 * Pages of one server query with Load more, each page cached under its own
 * key (`databasePageKey`). A new sort, filter or search keeps the current
 * rows on screen until its own first page arrives, so the view never
 * blanks between orders; `hasMore` belongs to the query on screen.
 */
function useServerPages<
  R,
  Page extends { rows: R[]; total?: number },
  P extends PageStart,
>({
  queryKey,
  rowId,
  enabled,
  retry,
  first,
  next,
  fetchPage,
}: {
  queryKey: QueryKey
  rowId: (row: R) => string
  enabled: boolean
  retry: boolean | undefined
  first: P
  /** The next page's start after this page (rows loaded so far), if any. */
  next: (page: Page, loaded: number) => P | undefined
  fetchPage: (start: P, signal: AbortSignal) => Promise<Page>
}) {
  const client = useQueryClient()
  const scope = hashKey(queryKey)
  const [paging, setPaging] = useState<Paging<Page>>(() => ({
    scope,
    key: queryKey,
    wanted: 1,
    held: [],
  }))
  let live = paging
  if (paging.scope !== scope) {
    // Another query: start at its first page and hold what was shown.
    const shown = pageStarts(
      client,
      paging.key,
      paging.wanted,
      first,
      next
    ).loaded
    live = {
      scope,
      key: queryKey,
      wanted: 1,
      held: shown.length > 0 ? shown : paging.held,
    }
    setPaging(live)
  }
  const { starts } = pageStarts(client, live.key, live.wanted, first, next)
  const queries: UseQueryOptions<Page, Error>[] = starts.map((start) => ({
    queryKey: databasePageKey(live.key, start),
    queryFn: ({ signal }) => fetchPage(start, signal),
    enabled,
    ...(retry === undefined ? {} : { retry }),
  }))
  const summary = useQueries({ queries, combine: summarizePages<Page> })
  const loaded = useMemo(
    () => summary.data.filter((page): page is Page => page !== undefined),
    [summary.data]
  )
  const holding =
    summary.data[0] === undefined &&
    summary.error === null &&
    live.held.length > 0
  const shown = holding ? live.held : loaded
  const rows = useMemo(() => databasePageRows(shown, rowId), [shown, rowId])
  const last = summary.data.at(-1)
  const hasNextPage = last !== undefined && next(last, 0) !== undefined
  const liveKey = live.key
  const pages: DatabasePagesStatus = {
    isPending: summary.pending && !holding,
    isError: summary.error !== null,
    error: summary.error,
    isFetching: summary.fetching,
    isPlaceholderData: holding,
    isFetchingNextPage: summary.fetchingMore,
    isFetchNextPageError: summary.moreFailedAt > 0,
    hasNextPage,
    fetchNextPage: async () => {
      const failedStart =
        summary.moreFailedAt > 0 ? starts[summary.moreFailedAt] : undefined
      if (failedStart !== undefined) {
        await client.refetchQueries({
          queryKey: databasePageKey(liveKey, failedStart),
          exact: true,
        })
        return
      }
      setPaging((current) =>
        current.scope === scope
          ? { ...current, wanted: starts.length + 1 }
          : current
      )
    },
    // Try again loads only the pages that failed (the first page when
    // none did), never every page on screen.
    refetch: () =>
      summary.error !== null
        ? client.refetchQueries({
            queryKey: liveKey,
            type: "active",
            predicate: (query) => query.state.status === "error",
          })
        : client.refetchQueries({
            queryKey: databasePageKey(liveKey, starts[0] ?? first),
            exact: true,
          }),
  }
  return {
    pages,
    rows,
    total: shown[0]?.total ?? rows.length,
    hasMore: hasNextPage && !holding,
    first: shown[0],
  }
}

/**
 * Pages of one server query with Load more, for a database register or one
 * board lane: offset pages, each cached on its own (`databasePageKey`).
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
  const { pages, rows, total, hasMore } = useServerPages<
    R,
    DatabasePage<R>,
    number
  >({
    queryKey,
    rowId,
    enabled,
    retry: undefined,
    first: 0,
    next: (page, loaded) => (page.has_more ? loaded : undefined),
    fetchPage,
  })
  return { pages, rows, total, hasMore }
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
  const { pages, rows, total, hasMore, first } = useServerPages<
    R,
    DatabaseCursorPage<R>,
    string | null
  >({
    queryKey,
    rowId,
    enabled,
    retry,
    first: null,
    next: (page) => page.next ?? undefined,
    fetchPage,
  })
  return {
    pages,
    rows,
    total,
    hasMore,
    /** What the first page said about the whole list. */
    meta: first?.meta,
  }
}
