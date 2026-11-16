import { useCallback, useSyncExternalStore } from "react"
import {
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query"

import { customRulesToQuery } from "@/components/database/database-custom-properties"
import { splitRules } from "@/components/database/database-engine"
import {
  viewRules,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import {
  cachedPages,
  type DatabaseCursorPage,
} from "@/components/database/use-database-pages"
import { customQueryKey } from "@/components/database/database-custom-query"
import { fetchDevicePage } from "@/lib/api"
import type { CustomPropertyFilter } from "@/lib/custom-properties"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { DeviceView } from "@/lib/types"

import { deviceStatusOf } from "./device-database"
import { catalogIdentity } from "./device-identity"
import type {
  DeviceIdentifierKind,
  DeviceStatus,
  DevicesSearch,
} from "./device-register-search"

/** What the device list asks the server for. */
export type DeviceQuery = {
  kind: DeviceIdentifierKind
  identifier: string
  status?: DeviceStatus
  item?: string
  /**
   * The shop's own device property rules as `cp_filter` values. The pages
   * follow the device id, so the endpoint refuses `cp_sort`: none is sent.
   */
  cpFilters: readonly CustomPropertyFilter[]
}

/**
 * The server query of a saved view, the settled search and the URL;
 * `columns` are the view's, with `serverFilter` on the columns whose
 * rules the server applies (Status, and the shop's properties).
 */
export function deviceQueryOf(
  search: Pick<DevicesSearch, "by" | "item">,
  view: DatabaseView,
  identifier: string,
  columns: readonly DatabaseColumn<DeviceView>[] = []
): DeviceQuery {
  return {
    kind: search.by ?? "imei",
    identifier,
    status: deviceStatusOf(view, columns),
    item: search.item,
    cpFilters: customRulesToQuery(
      splitRules(viewRules(view), columns).server,
      columns
    ).filters,
  }
}

/** The cache key of one device query at one page size. */
export function deviceRegisterKey(query: DeviceQuery, limit: number) {
  return [
    ...keys.devicePages(
      `${query.kind}|${query.identifier}|${query.status ?? ""}|${query.item ?? ""}|${customQueryKey(query.cpFilters)}`
    ),
    limit,
  ]
}

/** Every device register query, to refresh after a device arrives. */
export function devicePagesKey() {
  return businessQueryKey(["devices", "pages"] as const)
}

/**
 * One page of devices after a cursor (null for the first page). The
 * register pages this list by cursor, so each page's `next` lives in the
 * query's own cached pages, kept per business and filters by the query
 * key, and Load more and Download continue from it.
 */
export async function fetchDevices(
  query: DeviceQuery,
  cursor: string | null,
  limit: number,
  signal?: AbortSignal
): Promise<DatabaseCursorPage<DeviceView>> {
  const page = await fetchDevicePage(
    {
      imei: query.kind === "imei" ? query.identifier || undefined : undefined,
      serial:
        query.kind === "serial" ? query.identifier || undefined : undefined,
      status: query.status,
      variant_id: query.item,
      cursor,
      limit,
      cp_filters: query.cpFilters,
    },
    signal
  )
  return { rows: page.items, next: page.next_cursor ?? null }
}

/** The catalog name of an item, from a device of it the lists loaded. */
function loadedItemName(queryClient: QueryClient, item: string) {
  const cached = queryClient.getQueriesData<
    | DatabaseCursorPage<DeviceView>
    | InfiniteData<DatabaseCursorPage<DeviceView>>
  >({ queryKey: devicePagesKey() })
  for (const [, data] of cached) {
    for (const page of cachedPages(data)) {
      const row = page.rows.find((device) => device.variant_id === item)
      if (row) return catalogIdentity(row).name
    }
  }
  return null
}

/**
 * The item link's chip names the item from its own devices; before they
 * load (or when it has none) it stays generic. The rows load inside the
 * shared register, so the name follows the device pages in the cache.
 */
export function useLoadedItemName(item: string | undefined) {
  const queryClient = useQueryClient()
  const subscribe = useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
    [queryClient]
  )
  const name = useSyncExternalStore(subscribe, () =>
    item ? loadedItemName(queryClient, item) : null
  )
  return name ?? "Chosen item"
}
