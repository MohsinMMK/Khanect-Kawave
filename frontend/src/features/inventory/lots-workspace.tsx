import { pageSearchPatch } from "@/lib/route-search"
import { useCallback, useMemo, useState } from "react"
import {
  Tag01Icon,
  CheckmarkCircle02Icon,
  Location01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import { RegisterContent } from "@/components/register-content"
import { FilterChoice } from "@/components/filter-fields"
import { PermissionAlert } from "@/components/query-state"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { FieldGroup } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
import { RegisterRecords } from "@/components/register-records"
import { fetchInventoryLocations, fetchLotRegister } from "@/lib/api"
import { useRegisterDownload } from "@/hooks/use-register-download"
import { collectRegisterRows, exportColumnsFromTable } from "@/lib/export-table"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import { useRegisterTabs } from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import type { LotRegisterRow } from "@/lib/types"
import {
  readSort,
  useRegisterColumns,
  useTablePageSize,
} from "@/lib/register-state"
import { useUrlSearchText } from "@/lib/use-url-search-text"
import { useInventorySearch } from "./inventory-register"
import { LotAssignSheet, LotSettingsSheet } from "./lot-item-sheets"
import { LOT_LAYOUT_STORAGE_KEY, LotSheet } from "./lot-register"
import { lotColumns } from "./lot-register-columns"
import {
  DEFAULT_LOT_SORT,
  LOT_COLUMN_IDS,
  LOT_SORT_KEYS,
  LOT_SORT_OPTIONS,
  LOT_STATUSES,
  LOT_STATUS_OPTIONS,
  LOT_TABS_STORAGE_KEY,
  LOT_VIEWS,
  LOT_VIEW_VALUES,
  OPTIONAL_LOT_COLUMNS,
  lotStatus,
  lotViewFilter,
  useLotRegisterPage,
  type LotSearch,
  type LotSortKey,
  type LotView,
  type OptionalLotColumn,
} from "./lot-register-model"

/**
 * Batches & expiry: every batch in one register (`GET /api/inventory/lots`)
 * with All / Expiring soon / Expired views, server search, filters and
 * Display. A row opens the batch's sheet (or its full page, when the viewer
 * chose Full page) with its stock per location. An
 * owner or accountant sets an item's batch settings, or assigns old stock
 * to a batch, from the ⋯ menu.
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
  const view: LotView = search.view ?? "all"
  const tabs = useRegisterTabs(LOT_TABS_STORAGE_KEY, LOT_VIEWS, LOT_VIEW_VALUES)
  const shownTabs = tabs.tabs.includes(view)
    ? tabs.tabs
    : LOT_VIEW_VALUES.filter(
        (value) => value === view || tabs.tabs.includes(value)
      )
  const openView = useCallback(
    (next: LotView) =>
      onSearchChange({
        view: next === "all" ? undefined : next,
        status: undefined,
        batch: undefined,
      }),
    [onSearchChange]
  )
  const [text, setText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  const sort = readSort(search.sort, LOT_SORT_KEYS, DEFAULT_LOT_SORT)
  const setSort = (key: LotSortKey, direction: "asc" | "desc") => {
    const next = `${key}_${direction}` as const
    onSearchChange({ sort: next === DEFAULT_LOT_SORT ? undefined : next })
  }
  const columnState = useRegisterColumns({
    storageKey: "kawave.lots",
    ids: LOT_COLUMN_IDS,
    optional: OPTIONAL_LOT_COLUMNS,
    onSort: (key, direction) =>
      direction
        ? setSort(key as LotSortKey, direction)
        : onSearchChange({ sort: undefined }),
  })
  const lotLayout = useSheetLayout(LOT_LAYOUT_STORAGE_KEY, { onPhones: true })
  const lotPage = useInPlaceRecordPage(search.batch)
  const lotPageOpened = lotPage.opened
  const openRow = useCallback(
    (row: LotRegisterRow) => {
      if (lotLayout.fullPage && onSearchPush) {
        lotPageOpened(row.id)
        onSearchPush({ batch: row.id })
        return
      }
      onSearchChange({ batch: row.id })
    },
    [onSearchChange, onSearchPush, lotLayout.fullPage, lotPageOpened]
  )
  const columns = useMemo(() => {
    const byId = lotColumns(openRow)
    return columnState.shownIds.map((id) => byId[id])
  }, [openRow, columnState.shownIds])

  const statusFilter = view === "all" ? search.status : undefined
  const size = useTablePageSize("kawave.lots.page-size")
  const register = useLotRegisterPage(
    {
      ...lotViewFilter(view, statusFilter),
      location_id: search.location,
      search: settledSearch || undefined,
      sort: `${sort.key}_${sort.direction}`,
    },
    canView,
    {
      page: search.page ?? 1,
      onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
      size,
    }
  )
  const download = useRegisterDownload({
    name: "Batches",
    columns: useMemo(() => exportColumnsFromTable(columns), [columns]),
    load: (limit) =>
      collectRegisterRows(
        (offset, pageSize) =>
          fetchLotRegister({
            ...lotViewFilter(view, statusFilter),
            location_id: search.location,
            search: settledSearch || undefined,
            sort: `${sort.key}_${sort.direction}`,
            offset,
            limit: pageSize,
          }),
        limit
      ),
    disabled: !canView,
  })
  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: canView,
  })
  const locationOptions = (locations.data ?? [])
    .filter((location) => location.id !== "loc_transit")
    .map((location) => ({
      value: location.id,
      label: locationLabel(location),
    }))

  // A linked batch outside the loaded pages is fetched on its own.
  const loadedBatch = search.batch
    ? register.rows.find((row) => row.id === search.batch)
    : undefined
  const linkedBatch = useQuery({
    queryKey: keys.lotRegister(JSON.stringify({ id: search.batch })),
    queryFn: ({ signal }) =>
      fetchLotRegister({ id: search.batch, limit: 1 }, signal),
    enabled: canView && Boolean(search.batch) && !loadedBatch,
  })
  const sheetRow = search.batch
    ? (loadedBatch ??
      linkedBatch.data?.rows.find((row) => row.id === search.batch))
    : undefined

  const pageOpen = lotLayout.fullPage && Boolean(search.batch)

  // A batch task, for the item chosen in the sheet or the open batch's item.
  const [taskSheet, setTaskSheet] = useState<{
    kind: "settings" | "assign"
    variantId?: string
  } | null>(null)

  if (!canView) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Batches & expiry"
          titleIcon={Tag01Icon}
        />
        <PermissionAlert action="view batches" />
      </div>
    )
  }

  const appliedCount = (statusFilter ? 1 : 0) + (search.location ? 1 : 0)
  const filtered = Boolean(settledSearch || appliedCount)
  const clearFilters = { status: undefined, location: undefined }
  const chips = [
    ...(statusFilter
      ? [
          {
            key: "status",
            kind: "Status",
            label: lotStatus(statusFilter).label,
            clearLabel: "Clear status filter",
            onClear: () => onSearchChange({ status: undefined }),
          },
        ]
      : []),
    ...(search.location
      ? [
          {
            key: "location",
            kind: "Location",
            label:
              locationOptions.find((option) => option.value === search.location)
                ?.label ?? "Location",
            clearLabel: "Clear location filter",
            onClear: () => onSearchChange({ location: undefined }),
          },
        ]
      : []),
  ]
  const viewLabel = LOT_VIEWS.find((item) => item.value === view)?.label
  const caption = view === "all" ? "Batches" : `${viewLabel} batches`
  const emptyTitle = filtered
    ? "No matching batches"
    : view === "expiring"
      ? "No batches expiring soon"
      : view === "expired"
        ? "No expired batches"
        : "No batches yet"
  // A first-use empty state is the title alone.
  const emptyDescription = filtered
    ? "Try another item, batch number or supplier."
    : undefined

  const closeLot = () => onSearchChange({ batch: undefined })
  const lotSheet = (
    <LotSheet
      row={sheetRow}
      batchId={search.batch}
      lookup={{
        isLoading: linkedBatch.isLoading,
        error: linkedBatch.error,
        onRetry: () => void linkedBatch.refetch(),
      }}
      onClose={closeLot}
      onTask={
        canManage
          ? (kind, variantId) => {
              closeLot()
              setTaskSheet({ kind, variantId })
            }
          : undefined
      }
      sheetLayout={lotLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => lotPage.back(closeLot)}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {pageOpen ? lotSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => openView(value as LotView)}
      >
        <WorkspaceToolbar
          title="Batches & expiry"
          titleIcon={Tag01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Batch views"
              views={LOT_VIEWS}
              tabs={shownTabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "lot-search",
            label: "Search batches",
            placeholder: "Find item, batch number or supplier",
            shortPlaceholder: "Search",
            value: text,
            onValueChange: setText,
          }}
          actions={
            <RegisterDisplayMenu<LotSortKey, OptionalLotColumn>
              sortKey={sort.key}
              direction={sort.direction}
              options={LOT_SORT_OPTIONS}
              onSortChange={setSort}
              columns={OPTIONAL_LOT_COLUMNS}
              hiddenColumns={columnState.hidden}
              onToggleColumn={columnState.toggle}
            />
          }
          filters={{
            appliedCount,
            onClear: () => onSearchChange(clearFilters),
            children: (
              <FieldGroup>
                {view === "all" ? (
                  <FilterChoice
                    id="lot-status-filter"
                    icon={CheckmarkCircle02Icon}
                    label="Status"
                    anyLabel="Any status"
                    value={search.status ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        status: LOT_STATUSES.find((status) => status === value),
                      })
                    }
                    options={LOT_STATUS_OPTIONS}
                  />
                ) : null}
                <FilterChoice
                  id="lot-location-filter"
                  icon={Location01Icon}
                  label="Location"
                  anyLabel="Any location"
                  value={search.location ?? ""}
                  onChange={(value) =>
                    onSearchChange({ location: value || undefined })
                  }
                  options={locationOptions}
                />
              </FieldGroup>
            ),
          }}
          chips={chips}
          moreLabel="More batch actions"
          moreActions={[
            download,
            ...(canManage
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
              : []),
          ]}
        />
        <RegisterContent
          aria-label={caption}

          data-view={view}
        >
          <RegisterRecords
            register={register}
            columns={columns}
            caption={caption}
            empty={
              <RegisterEmpty
                icon={Tag01Icon}
                title={emptyTitle}
                description={emptyDescription}
                filtered={filtered}
                onClearFilters={() => {
                  setText("")
                  onSearchChange({ ...clearFilters, q: undefined })
                }}
              />
            }
            selectedId={search.batch}
            onOpen={openRow}
            sort={sort}
            columnMenu={columnState.menu}
            recovery="Batches could not be loaded. Check the connection and try again."
          />
        </RegisterContent>
      </Tabs>
      {pageOpen ? null : lotSheet}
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
    </div>
  )
}
