import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type QueryKey,
} from "@tanstack/react-query"

import type { RecordsTableColumnMenu } from "@/components/records-table"
import { announceHiddenColumn } from "@/components/records-table-notices"
import type {
  RegisterColumnOption,
  SortDirection,
} from "@/components/register-display-menu"
import type { TablePagerProps } from "@/components/table-pager"
import { useFitPageSize } from "@/hooks/use-fit-page-size"
import {
  useStoredColumnOrder,
  useStoredHiddenColumns,
  useStoredPageSize,
  type PageSizeChoice,
} from "@/lib/register-preferences"

/**
 * Paging, column and sort state shared by the registers on the Customers
 * standard: numbered pages under a fitted table (server offset pages,
 * cursor pages, or a full list cut on the client), Load more for boards,
 * stored column choices with the "hidden" undo toast, and sort values kept
 * in the URL.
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
 * A register's rows per page. `area` goes on the box that holds the table
 * (see `useFitPageSize`); `pageSize` is the viewer's stored count, or the
 * rows that fit the page while their choice is Fit; `ready` is false until
 * Fit has measured, so a query waits for it. `fixedSize` is for a view Fit cannot
 * measure (cards, a table in a collapsible group): it starts at that count and
 * the pager does not offer Fit.
 */
export function useTablePageSize(storageKey: string, fixedSize?: number) {
  const fit = useFitPageSize()
  const { choice, choose } = useStoredPageSize(storageKey, fixedSize ?? "fit")
  return {
    area: fit.attach,
    choice,
    choose,
    canFit: fixedSize === undefined,
    pageSize: choice === "fit" ? fit.fitRows : choice,
    ready: choice !== "fit" || fit.ready,
  }
}
export type TablePageSize = ReturnType<typeof useTablePageSize>

/**
 * The page and size of a full list loaded on the client, for a screen that
 * calls its hooks before it has its rows (`pageOfRows` cuts them later).
 * `resetKey` changes with the list's filters and returns to page 1.
 */
export function useTablePagingState({
  storageKey,
  resetKey = "",
}: {
  /** For example "kawave.catalog.products"; ".page-size" is added. */
  storageKey: string
  resetKey?: string
}) {
  const size = useTablePageSize(`${storageKey}.page-size`)
  const [page, setPage] = useState(1)
  const [seenKey, setSeenKey] = useState(resetKey)
  if (seenKey !== resetKey) {
    setSeenKey(resetKey)
    setPage(1)
  }
  return { size, page, setPage, scope: seenKey ?? "" }
}

/**
 * Cuts `rows` into the page `state` shows; a page past the end (rows
 * removed) shows the last one.
 */
export function pageOfRows<R>(
  rows: readonly R[],
  { size, page, setPage, scope }: ReturnType<typeof useTablePagingState>
): { area: TablePageSize["area"]; rows: R[]; pager: TablePagerProps } {
  const pages = Math.max(1, Math.ceil(rows.length / size.pageSize))
  const current = Math.min(page, pages)
  const shown = rows.slice(
    (current - 1) * size.pageSize,
    current * size.pageSize
  )
  return {
    area: size.area,
    rows: shown,
    pager: {
      page: current,
      pageSize: size.pageSize,
      sizeChoice: size.choice,
      rowCount: shown.length,
      total: rows.length,
      onPageChange: setPage,
      onSizeChange: (choice: PageSizeChoice) => {
        size.choose(choice)
        setPage(1)
      },
      scope,
    },
  }
}

/**
 * Page buttons for a full list loaded on the client (catalog, accounting,
 * Console): cuts `rows` into pages of the viewer's size. `resetKey` changes
 * with the list's filters and returns to page 1; a page past the end (rows
 * removed) shows the last one.
 */
export function useTablePaging<R>({
  rows,
  storageKey,
  resetKey = "",
}: {
  rows: readonly R[]
  storageKey: string
  resetKey?: string
}) {
  return pageOfRows(rows, useTablePagingState({ storageKey, resetKey }))
}

/**
 * The rows on screen for a paged query, and the number of rows before them.
 * A page that is loading keeps the last page's rows (`placeholderData`) and
 * a page that failed falls back to the last good page of the same `scope`,
 * so the register and its pager stay put; either way `offset` is where the
 * rows shown start, so the pager names the rows you see. A failure with no
 * rows to fall back to leaves `data` empty.
 */
function useShownPage<D extends { rows: readonly unknown[] }>({
  data,
  settling,
  failed,
  scope,
  offset,
}: {
  data: D | undefined
  settling: boolean
  failed: boolean
  scope: string
  /** Rows before the page this render asked for. */
  offset: number
}): { data: D | undefined; offset: number; kept: boolean } {
  const [loaded, setLoaded] = useState<{
    data: D
    scope: string
    offset: number
  }>()
  let latest = loaded
  if (
    data &&
    !settling &&
    (loaded?.data !== data ||
      loaded.scope !== scope ||
      loaded.offset !== offset)
  ) {
    latest = { data, scope, offset }
    setLoaded(latest)
  }
  if (data)
    return {
      data,
      offset: settling ? (latest?.offset ?? offset) : offset,
      kept: false,
    }
  if (failed && latest?.scope === scope && latest.data.rows.length > 0)
    return { data: latest.data, offset: latest.offset, kept: true }
  return { data: undefined, offset, kept: false }
}

/**
 * One offset page of a register at a time (`offset=(page-1)*size`, `limit=size`),
 * for routes that return `{rows, has_more, total?}`. The previous page's
 * rows stay on screen (`settling`) until the next page arrives. A page that
 * fails keeps the last good page and its pager, with Try again in the pager
 * (`error` is only set when there are no rows to keep). A new sort, filter
 * or search (a new `queryKey`) goes straight to page 1 (the page in the URL
 * follows); a page past the end moves back. With no `total`, the pager shows
 * Next only while `has_more` says so. The key sits under the register's own
 * key, so the refreshes that reach it today still do. `onPageChange` may
 * change identity on every render.
 */
export function useRegisterPage<R extends { id: string }>({
  queryKey,
  fetchPage,
  page: urlPage,
  onPageChange,
  size,
  enabled = true,
  label,
}: {
  queryKey: QueryKey
  fetchPage: (
    offset: number,
    limit: number,
    signal: AbortSignal
  ) => Promise<RegisterPage<R>>
  /** The page from 1, kept in the URL by the register. */
  page: number
  onPageChange: (page: number) => void
  size: TablePageSize
  enabled?: boolean
  label?: string
}) {
  const scope = JSON.stringify(queryKey)
  const latestOnPageChange = useRef(onPageChange)
  useEffect(() => {
    latestOnPageChange.current = onPageChange
  })
  const changePage = useCallback(
    (next: number) => latestOnPageChange.current(next),
    []
  )
  // A new scope starts at page 1 in this render, not after a fetch of the
  // old page number; the URL follows in the effect below.
  const [reset, setReset] = useState<{ scope: string; from: number | null }>({
    scope,
    from: null,
  })
  let resetFrom = reset.from
  if (reset.scope !== scope) {
    resetFrom = urlPage > 1 ? urlPage : null
    setReset({ scope, from: resetFrom })
  } else if (resetFrom !== null && urlPage !== resetFrom) {
    // The URL has followed.
    resetFrom = null
    setReset({ scope, from: null })
  }
  const page = resetFrom !== null ? 1 : urlPage
  useEffect(() => {
    if (resetFrom !== null) changePage(1)
  }, [resetFrom, changePage])

  const query = useQuery({
    queryKey: [...queryKey, "page", page, size.pageSize],
    placeholderData: keepPreviousData,
    enabled: enabled && size.ready,
    queryFn: ({ signal }) =>
      fetchPage((page - 1) * size.pageSize, size.pageSize, signal),
  })
  const settling = query.isPlaceholderData
  const shown = useShownPage({
    data: query.data,
    settling,
    failed: query.isError,
    scope,
    offset: (page - 1) * size.pageSize,
  })
  const rows = useMemo(() => uniqueRows(shown.data?.rows ?? []), [shown.data])
  const total = shown.data?.total
  const data = query.data
  const steppedBack = useRef(false)
  useEffect(() => {
    if (!data || settling) return
    if (data.rows.length > 0 || page <= 1) {
      steppedBack.current = false
      return
    }
    // Past the end: the last page that exists. With no total, one page back
    // (the last row was removed), then page 1 if that page is empty too, so
    // a stale link costs two requests, not one per page.
    let last: number
    if (data.total !== undefined) {
      last = Math.max(1, Math.ceil(data.total / size.pageSize))
    } else {
      last = steppedBack.current ? 1 : page - 1
      steppedBack.current = true
    }
    changePage(Math.max(1, Math.min(page - 1, last)))
  }, [data, settling, page, size.pageSize, changePage])
  const pager: TablePagerProps = {
    page,
    pageSize: size.pageSize,
    sizeChoice: size.choice,
    canFit: size.canFit,
    rowCount: rows.length,
    offset: shown.offset,
    total,
    hasNext: shown.data?.has_more,
    onPageChange: changePage,
    onSizeChange: (choice) => {
      size.choose(choice)
      if (urlPage !== 1) changePage(1)
    },
    pending: settling || (shown.kept && query.isFetching),
    failure: shown.kept ? { onRetry: () => void query.refetch() } : undefined,
    label,
    scope,
  }
  return {
    query,
    rows,
    total,
    settling,
    pager,
    area: size.area,
    /** The error to show instead of the register: none while there are rows to keep. */
    error: shown.data ? null : query.error,
  }
}

/** One page of a cursor route; `next_cursor` opens the page after it. */
export type CursorPage<R> = {
  rows: R[]
  next_cursor?: string | null
  has_more?: boolean
}

/**
 * A cursor route cannot jump to page N, so the pages visited are a stack of
 * cursors: Next pushes the page's `next_cursor`, Previous pops. The pager
 * shows Previous and Next only (`cursorOnly`) with no total. A new filter
 * (`queryKey`) or a new size starts again at the first page, forgetting the
 * pages visited before. A page that fails keeps the last good page and its
 * pager, with Try again in the pager (`error` is only set when there are no
 * rows to keep).
 */
export function useCursorPages<
  R extends { id: string },
  P extends CursorPage<R> = CursorPage<R>,
>({
  queryKey,
  fetchPage,
  size,
  enabled = true,
  label,
  keepRows,
  retry,
}: {
  queryKey: QueryKey
  fetchPage: (
    cursor: string | null,
    limit: number,
    signal: AbortSignal
  ) => Promise<P>
  size: TablePageSize
  enabled?: boolean
  label?: string
  /**
   * Whether the rows on screen may stand in while another query loads;
   * left out, they always do. A report returns false for another report's
   * rows, which would sit under the wrong columns.
   */
  keepRows?: (previous: P) => boolean
  /** Passed to the query: Console pages turn retries off to see an ended session at once. */
  retry?: boolean
}) {
  const scope = `${JSON.stringify(queryKey)}:${size.pageSize}`
  const [state, setState] = useState<{
    scope: string
    cursors: (string | null)[]
  }>({ scope, cursors: [null] })
  // A new filter or size starts again at the first page and drops the old stack.
  let current = state
  if (state.scope !== scope) {
    current = { scope, cursors: [null] }
    setState(current)
  }
  const cursors = current.cursors
  const cursor = cursors[cursors.length - 1] ?? null
  const query = useQuery<P, Error, P>({
    queryKey: [...queryKey, "cursor", cursor, size.pageSize],
    // Left out unless asked for, so the client's own default applies.
    ...(retry === undefined ? {} : { retry }),
    placeholderData: (previous) =>
      previous && (!keepRows || keepRows(previous)) ? previous : undefined,
    enabled: enabled && size.ready,
    queryFn: ({ signal }) => fetchPage(cursor, size.pageSize, signal),
  })
  const page = cursors.length
  const settling = query.isPlaceholderData
  const shown = useShownPage({
    data: query.data,
    settling,
    failed: query.isError,
    scope,
    offset: (page - 1) * size.pageSize,
  })
  const rows = useMemo(
    () => uniqueRows<R>(shown.data?.rows ?? []),
    [shown.data]
  )
  const pager: TablePagerProps = {
    page,
    pageSize: size.pageSize,
    sizeChoice: size.choice,
    rowCount: rows.length,
    offset: shown.offset,
    // After a failed page there is no cursor for the one beyond it.
    hasNext:
      !shown.kept &&
      Boolean(shown.data?.next_cursor && shown.data.has_more !== false),
    cursorOnly: true,
    onPageChange: (next) => {
      if (next < page) setState({ scope, cursors: cursors.slice(0, next) })
      else if (next > page && query.data?.next_cursor)
        setState({ scope, cursors: [...cursors, query.data.next_cursor] })
    },
    onSizeChange: (choice) => {
      size.choose(choice)
      setState({ scope, cursors: [null] })
    },
    pending: settling || (shown.kept && query.isFetching),
    failure: shown.kept ? { onRetry: () => void query.refetch() } : undefined,
    label,
    scope,
  }
  return {
    query,
    rows,
    settling,
    pager,
    area: size.area,
    /** The error to show instead of the register: none while there are rows to keep. */
    error: shown.data ? null : query.error,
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
