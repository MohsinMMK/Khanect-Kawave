import { useCallback, useSyncExternalStore } from "react"
import {
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query"

import {
  viewRules,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import {
  cachedPages,
  type DatabasePage,
} from "@/components/database/use-database-pages"
import {
  anyOfValues,
  columnServerRules,
} from "@/components/database/database-server-rules"
import { fetchWarrantyClaimPage, fetchWarrantySnapshotPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"

import {
  CLAIM_STATUS_OPTIONS,
  SNAPSHOT_STATUS_OPTIONS,
  viewStatus,
  type ClaimRow,
  type DeviceRow,
} from "./warranty-database"

/** Rows per Load more in the claim and device warranty registers. */
export const WARRANTY_PAGE_SIZE = 50

/** What the server filters a claim or device warranty page by. */
export type WarrantyRegisterQuery = {
  search: string | undefined
  status: string | undefined
}

/**
 * The one status the server lists: the Status chip, or a Status rule
 * ("Is any of") that leaves exactly one. Status rules the query cannot say
 * (several statuses, Is none of, an Or rule) are tested on the rows the
 * server sent (`passesServerRules` in the page's `rowInView`).
 */
function serverStatus(
  view: DatabaseView,
  options: readonly DatabaseOption[]
): string | undefined {
  const chip = viewStatus(view, options)
  const ruled = anyOfValues(columnServerRules(viewRules(view), "status"))
  if (!ruled) return chip
  const allowed = options
    .map((option) => option.value)
    .filter((value) => ruled.includes(value) && (!chip || value === chip))
  return allowed.length === 1 ? allowed[0] : chip
}

export function claimQueryOf(
  view: DatabaseView,
  search: string
): WarrantyRegisterQuery {
  return {
    search: search || undefined,
    status: serverStatus(view, CLAIM_STATUS_OPTIONS),
  }
}

export function deviceQueryOf(
  view: DatabaseView,
  search: string
): WarrantyRegisterQuery {
  return {
    search: search || undefined,
    status: serverStatus(view, SNAPSHOT_STATUS_OPTIONS),
  }
}

/** A status lane's query, or null when the view's own status leaves it out. */
export function statusLane(
  query: WarrantyRegisterQuery,
  option: DatabaseOption
): WarrantyRegisterQuery | null {
  return !query.status || query.status === option.value
    ? { ...query, status: option.value }
    : null
}

export function claimRegisterKey(
  query: WarrantyRegisterQuery,
  limit: number
): QueryKey {
  return [
    ...keys.claimPages(`${query.search ?? ""}|${query.status ?? "all"}`),
    limit,
  ]
}

export function deviceRegisterKey(
  query: WarrantyRegisterQuery,
  limit: number
): QueryKey {
  return [
    ...keys.warrantyPages({
      scope: "devices",
      search: query.search ?? "",
      status: query.status ?? "all",
    }),
    limit,
  ]
}

/** Every claim note register page (the main list and its lanes). */
const claimPagesPrefix = () => [...keys.claims, "pages"]
/** Every device warranty page, including the claim form's picker pages. */
const devicePagesPrefix = () => [...keys.deviceWarranties, "pages"]

type CursorPage<R> = { rows: R[]; next: string | null }

/*
 * Claim notes and device warranties page by cursor; the shared register
 * pages by offset. Each query and page size remembers the cursor that
 * continues after each offset it has loaded, so Load more, lanes and
 * Download ask for the next cursor. Pages load in order (first page
 * first), so the cursor is always known.
 */
function offsetPager<R>(
  load: (
    query: WarrantyRegisterQuery,
    cursor: string | null,
    limit: number,
    signal?: AbortSignal
  ) => Promise<CursorPage<R>>
) {
  const cursors = new Map<string, Map<number, string>>()
  return async (
    query: WarrantyRegisterQuery,
    offset: number,
    limit: number,
    signal?: AbortSignal
  ): Promise<DatabasePage<R>> => {
    const scope = `${JSON.stringify(query)}|${limit}`
    if (offset === 0) cursors.delete(scope)
    const cursor = offset === 0 ? null : cursors.get(scope)?.get(offset)
    if (cursor === undefined)
      throw new Error("This list changed. Reload it and try again.")
    const page = await load(query, cursor, limit, signal)
    if (page.next) {
      const next = cursors.get(scope) ?? new Map<number, string>()
      next.set(offset + page.rows.length, page.next)
      cursors.set(scope, next)
    }
    return { rows: page.rows, has_more: Boolean(page.next) }
  }
}

/** One page of claim notes as register rows, for the database and Download. */
export const fetchClaimRows = offsetPager<ClaimRow>(
  (query, cursor, limit, signal) =>
    fetchWarrantyClaimPage({ ...query, cursor, limit }, signal).then(
      (page) => ({
        rows: page.items.map((record): ClaimRow => ({
          ...record,
          id: record.claim.id,
        })),
        next: page.next_cursor ?? null,
      })
    )
)

/** One page of device warranties as register rows, for the database and Download. */
export const fetchDeviceRows = offsetPager<DeviceRow>(
  (query, cursor, limit, signal) =>
    fetchWarrantySnapshotPage({ ...query, cursor, limit }, signal).then(
      (page) => ({
        rows: page.items.map((record): DeviceRow => ({
          ...record,
          id: record.snapshot.id,
        })),
        next: page.next_cursor ?? null,
      })
    )
)

function useQueryCacheValue<T>(read: () => T): T {
  const queryClient = useQueryClient()
  const subscribe = useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
    [queryClient]
  )
  return useSyncExternalStore(subscribe, read)
}

/** A row with this id from any loaded register page under a key. */
function useLoadedRow<R extends { id: string }>(
  prefix: () => QueryKey,
  id: string | undefined
): R | undefined {
  const queryClient = useQueryClient()
  return useQueryCacheValue(() => {
    if (!id) return undefined
    // Register pages are cached one per key; the picker keeps infinite pages.
    const cached = queryClient.getQueriesData<
      DatabasePage<R> | InfiniteData<DatabasePage<R>>
    >({ queryKey: prefix() })
    for (const [, data] of cached) {
      for (const page of cachedPages(data)) {
        // The claim form's picker keeps its own page shape under this key.
        if (!Array.isArray(page?.rows)) continue
        const row = page.rows.find((candidate) => candidate.id === id)
        if (row) return row
      }
    }
    return undefined
  })
}

/**
 * A claim note the registers already loaded, so its sheet shows at once
 * from another register (the rows load inside the shared register).
 */
export function useLoadedClaim(id: string | undefined) {
  return useLoadedRow<ClaimRow>(claimPagesPrefix, id)
}

/** A device warranty the registers already loaded; see `useLoadedClaim`. */
export function useLoadedDeviceWarranty(id: string | undefined) {
  return useLoadedRow<DeviceRow>(devicePagesPrefix, id)
}

/**
 * The device warranty register on screen has answered (rows or a failure):
 * a linked warranty waits for it before it is looked up by id, since the
 * register may already hold it.
 */
export function useDeviceRegisterAnswered() {
  const queryClient = useQueryClient()
  return useQueryCacheValue(() =>
    queryClient
      .getQueryCache()
      .findAll({ queryKey: devicePagesPrefix() })
      .some(
        (query) =>
          // A register page's key ends `[limit, "page", start]`.
          query.queryKey.at(-3) === WARRANTY_PAGE_SIZE &&
          query.queryKey.at(-2) === "page" &&
          query.getObserversCount() > 0 &&
          query.state.status !== "pending"
      )
  )
}
