import { useCallback, useSyncExternalStore } from "react"
import {
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from "@tanstack/react-query"

/**
 * The latest copy of one register row in the cached register pages under
 * `prefix`, read again whenever the query cache changes. A side panel opened
 * from a row therefore shows the row's new server values once a save
 * refreshes the register, instead of the copy taken when it was clicked.
 * When several cached queries hold the row, the most recently fetched wins;
 * undefined while no cached page holds it.
 */
export function useRegisterRow<Page, Row extends { id: string }>(
  prefix: QueryKey,
  id: string | undefined,
  rowsOf: (page: Page) => readonly Row[]
): Row | undefined {
  const cache = useQueryClient().getQueryCache()
  const subscribe = useCallback(
    (onChange: () => void) => cache.subscribe(onChange),
    [cache]
  )
  // Returns a row object held by the cache, so the snapshot stays the same
  // object until the cached pages themselves change.
  const read = (): Row | undefined => {
    if (!id) return undefined
    let found: Row | undefined
    let foundAt = -1
    for (const query of cache.findAll({ queryKey: prefix })) {
      // Load more views cache infinite pages; the List caches one page.
      const data = query.state.data as InfiniteData<Page> | Page | undefined
      if (!data || typeof data !== "object") continue
      const pages = Array.isArray((data as InfiniteData<Page>).pages)
        ? (data as InfiniteData<Page>).pages
        : [data as Page]
      if (query.state.dataUpdatedAt <= foundAt) continue
      for (const page of pages) {
        // Another register's page shape under the same prefix holds no rows.
        const rows: readonly Row[] | undefined = page ? rowsOf(page) : undefined
        if (!rows) continue
        const row = rows.find((candidate) => candidate.id === id)
        if (row) {
          found = row
          foundAt = query.state.dataUpdatedAt
          break
        }
      }
    }
    return found
  }
  return useSyncExternalStore(subscribe, read, read)
}
