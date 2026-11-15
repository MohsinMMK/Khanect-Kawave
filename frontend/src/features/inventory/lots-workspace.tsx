import { useMemo, useState } from "react"
import { Settings01Icon, Tag01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { passesServerRules } from "@/components/database/database-server-rules"
import type {
  DatabaseLegacyLink,
  DatabaseRecordSlot,
} from "@/components/database/use-database-register-page"
import { fetchLotRegister } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { LotRegisterRow } from "@/lib/types"

import {
  type LotSearch,
  type LotView,
  useInventorySearch,
} from "./inventory-search"
import { useInventoryLocations } from "./inventory-locations"
import { LotAssignSheet, LotSettingsSheet } from "./lot-item-sheets"
import {
  DEFAULT_LOT_VIEWS,
  LOT_VIEWS_STORAGE_KEY,
  fetchLotPage,
  lotColumns,
  lotFace,
  lotFilters,
  lotGroups,
  lotQueryOf,
  lotRegisterKey,
  lotRowLabel,
  lotStatusLane,
} from "./lot-database"
import { LOT_LAYOUT_STORAGE_KEY, LotSheet } from "./lot-register"

/** The saved view an old `view=` link asks for. */
const LEGACY_VIEWS: Record<Exclude<LotView, "all">, string> = {
  expiring: "expiring",
  expired: "expired",
}

/**
 * Tabs, status, sort and page now live in the views: an old link's view
 * and location open once, and the rest leave the URL.
 */
const LOT_LEGACY_LINKS: readonly DatabaseLegacyLink<LotSearch>[] = [
  {
    when: (search) =>
      Boolean(
        search.view ||
        search.status ||
        search.location ||
        search.sort ||
        search.page
      ),
    view: (view, search) =>
      Boolean(
        search.view &&
        search.view !== "all" &&
        view.id === LEGACY_VIEWS[search.view]
      ),
    filters: (search): Record<string, string[]> =>
      search.location ? { location: [search.location] } : {},
    drop: {
      view: undefined,
      status: undefined,
      location: undefined,
      sort: undefined,
      page: undefined,
    },
  },
]

const lotRowId = (row: LotRegisterRow) => row.id
const lotLabel = () => "Batches"
const lotLanes = { status: lotStatusLane }

type LotTask = { kind: "settings" | "assign"; variantId?: string }

/**
 * Batches & expiry: every batch as a shared database (DESIGN.md "Database
 * views"), laid out like Customers (`GET /api/inventory/lots`). Saved
 * views keep their Status and Location filters, sort, grouping and columns
 * in this browser; the server does the filters, the sort and the search
 * (`q`). A batch's stock changes through receiving, selling and
 * correcting, so its cells only show. A row opens the batch in the side
 * peek (`batch=<id>`), or its full page in place of the register. An
 * owner or accountant sets an item's batch settings, or assigns old stock
 * to a batch, from the ⋯ menu or the batch's own. An old `view=`, `status=`,
 * `location=`, `sort=` or `page=` link opens the matching view once.
 */
export function LotsWorkspace({
  search: routeSearch,
  onSearchChange: onRouteSearchChange,
  onSearchPush,
}: {
  /** The route's search params; without them the page keeps its own. */
  search?: LotSearch
  onSearchChange?: (patch: Partial<LotSearch>) => void
  /** Opens a batch's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<LotSearch>) => void
} = {}) {
  const { user } = useAuth()
  const canView = user ? isBooksRole(user.role) : false
  // Batch settings and assigning old stock change stock records.
  const canManage = can(user, "stock_manage")
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )

  const { options: locationOptions } = useInventoryLocations(canView)
  const columns = useMemo(
    () => lotColumns({ locationOptions }),
    [locationOptions]
  )
  const filters = useMemo(() => lotFilters(locationOptions), [locationOptions])
  const groups = useMemo(() => lotGroups(), [])

  // A batch task, for the item chosen in the sheet or the open batch's item.
  const [taskSheet, setTaskSheet] = useState<LotTask | null>(null)

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Batches & expiry",
        icon: Tag01Icon,
        moreLabel: "More batch actions",
        noun: ["batch", "batches"],
        // The frame and Download keep the register's short name.
        label: lotLabel,
        views: {
          storageKey: LOT_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_LOT_VIEWS,
          firstGroup: "status",
        },
        columns,
        filters,
        groups,
        rowId: lotRowId,
        rowLabel: lotRowLabel,
        face: lotFace,
        rowMuted: (row) => row.status === "empty",
        // Status and Location rules the query cannot say hold on its rows.
        rowInView: (row, view) => passesServerRules(row, view, columns),
        search: {
          label: "Search batches",
          placeholder: "Find item, batch number or supplier",
        },
        source: {
          kind: "paged",
          queryOf: lotQueryOf,
          queryKey: lotRegisterKey,
          fetchPage: fetchLotPage,
          // A status follows the batch's stock and expiry date, so cards
          // do not move between lanes.
          lanes: lotLanes,
        },
        empty: {
          icon: Tag01Icon,
          // A view's own filters are the view; the search narrows it.
          words: ({ searched, view }) => {
            if (searched)
              return {
                title: "No matching batches",
                description: "Try another item, batch number or supplier.",
                filtered: true,
              }
            const status = lotQueryOf(view, "").status
            // A first-use empty state is the title alone.
            return {
              title:
                status === "expiring"
                  ? "No batches expiring soon"
                  : status === "expired"
                    ? "No expired batches"
                    : "No batches yet",
              filtered: false,
            }
          },
        },
        loadError: {
          title: "Could not load batches",
          recovery:
            "Batches could not be loaded. Check the connection and try again.",
        },
      }}
      url={{ search, onChange: onSearchChange, onPush: onSearchPush }}
      access={{ allowed: canView, action: "view batches" }}
      legacy={LOT_LEGACY_LINKS}
      record={{
        key: "batch",
        layoutStorageKey: LOT_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <LotRecord
            slot={slot}
            enabled={canView}
            onTask={
              canManage
                ? (kind, variantId) => {
                    slot.onClose()
                    setTaskSheet({ kind, variantId })
                  }
                : undefined
            }
          />
        ),
      }}
      moreActions={
        canManage
          ? [
              {
                label: "Batch settings",
                icon: Settings01Icon,
                onSelect: () => setTaskSheet({ kind: "settings" }),
              },
              {
                label: "Assign old stock to a batch",
                icon: Tag01Icon,
                onSelect: () => setTaskSheet({ kind: "assign" }),
              },
            ]
          : []
      }
    >
      <LotSettingsSheet
        open={taskSheet?.kind === "settings"}
        variantId={taskSheet?.variantId}
        onClose={() => setTaskSheet(null)}
      />
      <LotAssignSheet
        open={taskSheet?.kind === "assign"}
        variantId={taskSheet?.variantId}
        onClose={() => setTaskSheet(null)}
      />
    </DatabaseRegisterPage>
  )
}

/**
 * The open batch: the register's row, or, for a linked batch outside the
 * loaded pages, the batch fetched on its own.
 */
function LotRecord({
  slot,
  enabled,
  onTask,
}: {
  slot: DatabaseRecordSlot<LotRegisterRow>
  enabled: boolean
  onTask?: (kind: "settings" | "assign", variantId: string) => void
}) {
  const batchId = slot.id
  const linkedBatch = useQuery({
    queryKey: keys.lotRegister(JSON.stringify({ id: batchId })),
    queryFn: ({ signal }) =>
      fetchLotRegister({ id: batchId, limit: 1 }, signal),
    enabled: enabled && Boolean(batchId) && !slot.row,
  })
  const row = batchId
    ? (slot.row ?? linkedBatch.data?.rows.find((item) => item.id === batchId))
    : undefined
  return (
    <LotSheet
      views={slot.views}
      row={row}
      batchId={batchId}
      lookup={{
        isLoading: linkedBatch.isLoading,
        error: linkedBatch.error,
        onRetry: () => void linkedBatch.refetch(),
      }}
      onClose={slot.onClose}
      onTask={onTask}
      sheetLayout={slot.sheetLayout}
      presentation={slot.presentation}
      onBack={slot.onBack}
      ids={slot.ids}
      onSwitch={slot.onSwitch}
    />
  )
}
