import { PackageReceive01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo, useState } from "react"

import type {
  DatabaseOption,
  DatabaseView,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { passesServerRules } from "@/components/database/database-server-rules"
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import type { DatabaseCursorPage } from "@/components/database/use-database-pages"
import {
  fetchInventoryLocations,
  fetchStockMovements,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import type { StockMovement } from "@/lib/types"
import { useDeviceLabels } from "@/lib/use-device-labels"

import {
  type StockMovementsSearch,
  useInventorySearch,
} from "./inventory-search"
import {
  DEFAULT_MOVEMENT_VIEWS,
  MOVEMENT_VIEWS_STORAGE_KEY,
  movementColumns,
  movementFace,
  movementFilters,
  movementFiltersOf,
  movementDeviceText,
  movementGroups,
  movementQueryOf,
  movementRowLabel,
  type MovementQuery,
} from "./stock-movement-database"
import {
  STOCK_MOVEMENT_LAYOUT_STORAGE_KEY,
  StockMovementSheet,
} from "./stock-movement-details"
import { stockHistoryCsv } from "./stock-movement-model"

/** The tabs now live in the views: an old link's type opens its view once. */
const MOVEMENT_LEGACY_LINKS: readonly DatabaseLegacyLink<StockMovementsSearch>[] =
  [
    {
      when: (search) => Boolean(search.view),
      view: (view, search) =>
        view.layout === "table" && view.filters.kind?.[0] === search.view,
      // No saved view of that type: the open view takes the type.
      filters: (search): Record<string, string[]> =>
        search.view ? { kind: [search.view] } : {},
      drop: { view: undefined },
    },
  ]

const movementId = (row: StockMovement) => row.id
const movementLabel = () => "Stock history"

function movementQueryKey(query: MovementQuery, limit: number) {
  return [
    ...keys.stockMovements({ ...movementFiltersOf(query), limit }),
    "load-more",
  ]
}

async function fetchMovementPage(
  query: MovementQuery,
  cursor: string | null,
  limit: number
): Promise<DatabaseCursorPage<StockMovement>> {
  const page = await fetchStockMovements({
    ...movementFiltersOf(query),
    cursor: cursor ?? undefined,
    limit,
  })
  return { rows: page.rows, next: page.next_cursor ?? null }
}

/**
 * A board by type loads each lane's own pages (cursor pages count nothing,
 * so a lane shows no total); a view filtered to one type shows its lane
 * alone. An entry's type is fixed when it is posted, so cards do not move.
 */
const movementLanes = {
  kind: (query: MovementQuery, option: DatabaseOption) =>
    query.kind && query.kind !== option.value
      ? null
      : { ...query, kind: option.value },
}

function movementFiltered(view: DatabaseView) {
  const query = movementQueryOf(view, "")
  return Boolean(query.kind || query.from || query.location || query.item)
}

/**
 * `/stock-movements`: every stock entry, newest first, as a shared
 * database (DESIGN.md "Database views"), laid out like Customers. Saved
 * views keep their Type, Date, Location and Item filters, grouping and
 * columns in this browser; the server does the filters and the search
 * (`q`, matched across the whole history: item, code, source and IMEI or
 * serial number). Stock history is posted fact, so its cells and its peek
 * only show. A row opens the entry in the side peek, or its full page in
 * place of the register; an entry has no address of its own, so it is not
 * in the URL. An old `view=` link opens the matching view once.
 */
export function StockMovementsWorkspace({
  search: routeSearch,
  onSearchChange: onRouteSearchChange,
}: {
  /** The route's search params; without them the page keeps its own. */
  search?: StockMovementsSearch
  onSearchChange?: (patch: Partial<StockMovementsSearch>) => void
} = {}) {
  const { user } = useAuth()
  const canView = user?.role !== "cashier"
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )

  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: canView,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canView,
  })
  const locationOptions = useMemo<DatabaseOption[]>(
    () =>
      (locations.data ?? []).map((location) => ({
        value: location.id,
        label: locationLabel(location),
      })),
    [locations.data]
  )
  const itemOptions = useMemo<DatabaseOption[]>(
    () =>
      (variants.data ?? []).map((item) => ({
        value: item.id,
        label: `${item.sku} · ${item.name}`,
      })),
    [variants.data]
  )
  const filters = useMemo(
    () => movementFilters({ locationOptions, itemOptions }),
    [locationOptions, itemOptions]
  )
  const groups = useMemo(() => movementGroups(), [])

  // Rows name the device by its IMEI or serial (never its raw id). The
  // server sends them on each row; only a row without them (an older
  // server) looks its device up.
  const [shownRows, setShownRows] = useState<readonly StockMovement[]>([])
  const rowDeviceNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const row of shownRows) {
      const text = movementDeviceText(row)
      if (row.device_id && text !== undefined) names.set(row.device_id, text)
    }
    return names
  }, [shownRows])
  const unnamedDevices = useMemo(
    () =>
      shownRows.flatMap((row) =>
        row.device_id && !rowDeviceNames.has(row.device_id)
          ? [row.device_id]
          : []
      ),
    [shownRows, rowDeviceNames]
  )
  const { deviceLabel: lookedUpLabel } = useDeviceLabels(
    unnamedDevices,
    canView
  )
  const deviceLabel = useCallback(
    (deviceId: string) =>
      rowDeviceNames.get(deviceId) ?? lookedUpLabel(deviceId),
    [rowDeviceNames, lookedUpLabel]
  )
  const columns = useMemo(
    () => movementColumns({ deviceLabel, locationOptions }),
    [deviceLabel, locationOptions]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Stock history",
        icon: PackageReceive01Icon,
        moreLabel: "More stock history actions",
        noun: ["stock entry", "stock entries"],
        label: movementLabel,
        views: {
          storageKey: MOVEMENT_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_MOVEMENT_VIEWS,
          firstGroup: "kind",
        },
        columns,
        filters,
        groups,
        rowId: movementId,
        rowLabel: movementRowLabel,
        face: movementFace,
        // What the query could not say (several types, Is none of, an Or
        // rule) still narrows the rows it sent.
        rowInView: (row, view) => passesServerRules(row, view, columns),
        search: {
          label: "Search stock history",
          placeholder: "Find item, code, source or device",
        },
        source: {
          kind: "cursor",
          queryOf: movementQueryOf,
          queryKey: movementQueryKey,
          fetchPage: fetchMovementPage,
          lanes: movementLanes,
          laneEmpty: () => "No stock history",
        },
        // A download pages through every matching entry, not just the page
        // on screen. CSV keeps the server's own columns.
        download: {
          serverCsv: (query, limit) =>
            stockHistoryCsv(movementFiltersOf(query), limit),
        },
        empty: {
          icon: PackageReceive01Icon,
          // A view's own filters are the view; the search narrows it.
          words: ({ searched, view }) =>
            searched
              ? {
                  title: "No matching stock history",
                  description:
                    "Nothing matches this search. Try other words or clear it.",
                  filtered: true,
                }
              : movementFiltered(view)
                ? {
                    title: "No matching stock history",
                    description:
                      "Try another type, date range, location or item.",
                    filtered: false,
                  }
                : {
                    title: "No stock history yet",
                    description:
                      "Sales, purchases, stock corrections and transfers appear here.",
                    filtered: false,
                  },
        },
        loadError: {
          title: "Could not load stock history",
          recovery:
            "Stock history could not be loaded. Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange }}
      access={{ allowed: canView, action: "view stock history" }}
      legacy={MOVEMENT_LEGACY_LINKS}
      onShownRows={setShownRows}
      record={{
        layoutStorageKey: STOCK_MOVEMENT_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        // Posted history never changes, so the row a view handed over stays
        // as it was.
        render: (slot) => (
          <StockMovementSheet
            movement={slot.row}
            onClose={slot.onClose}
            deviceLabel={(deviceId) =>
              (slot.row && deviceId === slot.row.device_id
                ? movementDeviceText(slot.row)
                : undefined) ?? deviceLabel(deviceId)
            }
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
    />
  )
}
