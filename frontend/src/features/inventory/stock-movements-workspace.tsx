import {
  PackageReceive01Icon,
  Calendar03Icon,
  Location01Icon,
  PackageIcon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useMemo, useRef, useState } from "react"

import { FilterChoice, FilterSection } from "@/components/filter-fields"
import { DatePickerField } from "@/components/date-picker-field"
import {
  ErrorAlert,
  PermissionAlert,
  QueryGate,
} from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { SettlingNote, SettlingRows } from "@/components/settling-rows"
import { TablePager } from "@/components/table-pager"
import { Button } from "@/components/ui/button"
import { Field, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs } from "@/components/ui/tabs"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarChip,
} from "@/components/workspace-toolbar"
import { RegisterEmpty } from "@/components/register-empty"
import {
  fetchDevices,
  fetchInventoryLocations,
  fetchStockMovements,
  fetchStockMovementsCsv,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  InventoryLocation,
  StockMovement,
  StockMovementFilters,
  Variant,
} from "@/lib/types"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  collectPages,
  csvRowCount,
  EXPORT_PAGE_SIZE,
  exportColumnsFromTable,
} from "@/lib/export-table"
import { useRegisterTabs } from "@/lib/register-preferences"
import {
  useCursorPages,
  useRegisterColumns,
  useTablePageSize,
} from "@/lib/register-state"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import { useInventorySearch } from "./inventory-register"
import { movementColumns } from "./stock-movement-columns"
import {
  STOCK_MOVEMENT_LAYOUT_STORAGE_KEY,
  StockMovementSheet,
} from "./stock-movement-details"
import { useSheetLayout } from "@/components/record-sheet-model"
import {
  DEFAULT_MOVEMENT_TABS,
  MOVEMENT_COLUMN_IDS,
  MOVEMENT_TABS_STORAGE_KEY,
  MOVEMENT_VIEWS,
  OPTIONAL_MOVEMENT_COLUMNS,
  type MovementColumn,
  type MovementView,
  type OptionalMovementColumn,
  type StockMovementsSearch,
} from "./stock-movement-model"

const emptyFilters: StockMovementFilters = {}

/**
 * The server CSV for every matching entry, one 100-entry page at a time (the
 * server's page limit), joined under one header. Each page's cursor comes
 * from its `x-next-cursor` header, so every page is asked for once.
 */
async function stockHistoryCsv(filters: StockMovementFilters, limit: number) {
  let text = ""
  let count = 0
  let cursor: string | undefined
  for (;;) {
    const pageSize = Math.min(EXPORT_PAGE_SIZE, limit - count)
    const page = await fetchStockMovementsCsv({
      ...filters,
      cursor,
      limit: pageSize,
    })
    if (text === "") text = page.csv
    else {
      if (!text.endsWith("\n")) text += "\r\n"
      text += page.csv.slice(page.csv.indexOf("\n") + 1)
    }
    const rows = csvRowCount(page.csv)
    count += rows
    if (!page.next_cursor || rows === 0) return { text, truncated: false }
    if (count >= limit) return { text, truncated: true }
    cursor = page.next_cursor
  }
}

type FilterFieldsProps = {
  idPrefix: string
  draft: StockMovementFilters
  dateRangeInvalid: boolean
  locations: InventoryLocation[]
  variants: Variant[]
  locationPending: boolean
  variantPending: boolean
  locationError: unknown
  variantError: unknown
  onRetryLocations: () => void
  onRetryVariants: () => void
  onUpdate: (key: keyof StockMovementFilters, value: string) => void
  deviceQuery: string
  deviceError: string | null
  onDeviceQuery: (value: string) => void
}

function FilterFields({
  idPrefix,
  draft,
  dateRangeInvalid,
  locations,
  variants,
  locationPending,
  variantPending,
  locationError,
  variantError,
  onRetryLocations,
  onRetryVariants,
  onUpdate,
  deviceQuery,
  deviceError,
  onDeviceQuery,
}: FilterFieldsProps) {
  return (
    <div className="grid min-w-0 gap-3">
      {locationError ? (
        <div>
          <ErrorAlert
            error={locationError}
            title="Could not load location filters"
            onRetry={onRetryLocations}
          />
        </div>
      ) : null}
      {variantError ? (
        <div>
          <ErrorAlert
            error={variantError}
            title="Could not load item filters"
            onRetry={onRetryVariants}
          />
        </div>
      ) : null}
      <FilterSection icon={Calendar03Icon} label="Date">
        <div className="grid grid-cols-2 gap-2">
          <DatePickerField
            id={`${idPrefix}-from`}
            label="From date"
            value={draft.from_date ?? ""}
            onChange={(value) => onUpdate("from_date", value)}
            aria-invalid={dateRangeInvalid}
          />
          <DatePickerField
            id={`${idPrefix}-to`}
            label="To date"
            value={draft.to_date ?? ""}
            onChange={(value) => onUpdate("to_date", value)}
            aria-invalid={dateRangeInvalid}
          />
        </div>
      </FilterSection>
      <FilterChoice
        id={`${idPrefix}-location`}
        icon={Location01Icon}
        label="Location"
        anyLabel="All locations"
        value={draft.location_id ?? ""}
        onChange={(value) => onUpdate("location_id", value)}
        disabled={locationPending || Boolean(locationError)}
        options={locations.map((item) => ({
          value: item.id,
          label: locationLabel(item),
        }))}
      />
      <FilterChoice
        id={`${idPrefix}-variant`}
        icon={PackageIcon}
        label="Item"
        anyLabel="All items"
        value={draft.variant_id ?? ""}
        onChange={(value) => onUpdate("variant_id", value)}
        disabled={variantPending || Boolean(variantError)}
        options={variants.map((item) => ({
          value: item.id,
          label: `${item.sku} · ${item.name}`,
        }))}
      />
      <FilterSection
        icon={SmartPhone01Icon}
        label="IMEI or serial number"
        labelFor={`${idPrefix}-device`}
      >
        <Field data-invalid={Boolean(deviceError)}>
          <Input
            id={`${idPrefix}-device`}
            value={deviceQuery}
            onChange={(event) => onDeviceQuery(event.target.value)}
            placeholder="Full IMEI or serial number"
            dir="ltr"
            aria-invalid={Boolean(deviceError)}
            aria-describedby={
              deviceError ? `${idPrefix}-device-error` : undefined
            }
          />
          {deviceError ? (
            <FieldError id={`${idPrefix}-device-error`}>
              {deviceError}
            </FieldError>
          ) : null}
        </Field>
      </FilterSection>
      {dateRangeInvalid ? (
        <p className="text-sm text-destructive">
          From date cannot be after to date.
        </p>
      ) : null}
    </div>
  )
}

/**
 * `/stock-movements`: every stock entry, newest first. The open view (one
 * kind of entry) and the search (`q`, matched by the API across the whole
 * history) live in the URL when the route passes them; filters stay on the
 * page.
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
  const [search, onSearchChange] = useInventorySearch(
    routeSearch,
    onRouteSearchChange
  )
  const view: MovementView = search.view ?? "all"
  const tabs = useRegisterTabs(
    MOVEMENT_TABS_STORAGE_KEY,
    MOVEMENT_VIEWS,
    DEFAULT_MOVEMENT_TABS
  )
  const [draft, setDraft] = useState<StockMovementFilters>(emptyFilters)
  const [applied, setApplied] = useState<StockMovementFilters>(emptyFilters)
  const [selectedMovementId, setSelectedMovementId] = useState<string | null>(
    null
  )
  const movementLayout = useSheetLayout(STOCK_MOVEMENT_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const registerColumns = useRegisterColumns<
    MovementColumn,
    OptionalMovementColumn
  >({
    storageKey: "kawave.stock-movements",
    ids: MOVEMENT_COLUMN_IDS,
    optional: OPTIONAL_MOVEMENT_COLUMNS,
  })
  // Staff filter by IMEI or serial number; the request still sends the
  // matching device's record (device_id). The loaded device list holds at
  // most 200 devices, so a number not found there is looked up exactly.
  const [deviceQuery, setDeviceQuery] = useState("")
  const [deviceError, setDeviceError] = useState<string | null>(null)
  const [deviceLookupPending, setDeviceLookupPending] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const deviceLookupSequence = useRef(0)
  const dateRangeInvalid = Boolean(
    draft.from_date && draft.to_date && draft.from_date > draft.to_date
  )

  // Typing settles into `q` (and the request) after a short pause.
  const [searchText, setSearchText] = useUrlSearchText(search.q ?? "", (q) =>
    onSearchChange({ q })
  )
  const settledSearch = (search.q ?? "").trim()
  // A new view or search, however it arrives (tabs, sidebar link, back
  // button), starts again from the first page.
  const pagedQuery = `${view}|${settledSearch}`
  const [pagedFor, setPagedFor] = useState(pagedQuery)
  if (pagedFor !== pagedQuery) {
    setPagedFor(pagedQuery)
    setSelectedMovementId(null)
  }

  const locations = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled: user?.role !== "cashier",
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: user?.role !== "cashier",
  })
  const devices = useQuery({
    queryKey: businessQueryKey(["devices", "stock-movement-history"]),
    queryFn: () => fetchDevices(),
    enabled: user?.role !== "cashier",
  })
  // Rows name the device (never its raw id); unknown ids fall back to a
  // plain serialized-device label.
  const deviceLabel = useMemo(
    () => (deviceId: string) =>
      devices.data
        ?.find((device) => device.id === deviceId)
        ?.identifiers.map((identifier) => identifier.value)
        .join(" · ") || "Device",
    [devices.data]
  )
  const columns = useMemo(() => {
    const byId = movementColumns({
      onOpen: (row) => setSelectedMovementId(row.id),
      deviceLabel,
    })
    return registerColumns.shownIds.map((id) => byId[id])
  }, [deviceLabel, registerColumns.shownIds, setSelectedMovementId])
  const eventKind = view === "all" ? undefined : view
  const requestFilters = {
    ...applied,
    event_kind: eventKind,
    search: settledSearch || undefined,
  }
  // Cursor pages: the current rows stay while a new search, view or page
  // loads, and a new view, search or filter starts at the first page.
  const size = useTablePageSize("kawave.stock-movements.page-size")
  const { area } = size
  const {
    query: movements,
    error: movementsError,
    rows,
    pager,
  } = useCursorPages<StockMovement>({
    queryKey: keys.stockMovements(requestFilters),
    size,
    enabled: user?.role !== "cashier",
    label: "Stock history pages",
    fetchPage: (cursor, limit) =>
      fetchStockMovements({
        ...requestFilters,
        cursor: cursor ?? undefined,
        limit,
      }),
  })
  // A download pages through every matching entry (100 at a time, up to the
  // bound), not just the page on screen. CSV keeps the server's own columns.
  const downloadFilters: StockMovementFilters = {
    ...applied,
    event_kind: eventKind,
    search: settledSearch || undefined,
  }
  const download = useRegisterDownload({
    name: "Stock history",
    columns: exportColumnsFromTable(columns),
    load: (limit) =>
      collectPages<StockMovement, string>({
        limit,
        fetchPage: async (pageCursor, pageSize) => {
          const page = await fetchStockMovements({
            ...downloadFilters,
            cursor: pageCursor ?? undefined,
            limit: pageSize,
          })
          return { rows: page.rows, next: page.next_cursor }
        },
      }),
    serverCsv: (limit) => stockHistoryCsv(downloadFilters, limit),
    disabled: user?.role === "cashier",
  })

  if (user?.role === "cashier") {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title="Stock history"
          titleIcon={PackageReceive01Icon}
        />
        <PermissionAlert action="view stock history" />
      </div>
    )
  }

  const selectedMovement = selectedMovementId
    ? rows.find((row) => row.id === selectedMovementId)
    : undefined
  const pageOpen = movementLayout.fullPage && Boolean(selectedMovement)
  const activeFilterCount = Object.values(applied).filter(Boolean).length
  const setView = (next: MovementView) =>
    onSearchChange({ view: next === "all" ? undefined : next })
  // The view is not a filter: an empty view names itself instead.
  const filtered = activeFilterCount > 0 || settledSearch !== ""
  // Typed text not yet sent, or rows still from the last search, view or
  // page: they stay on screen, busy and dimmed, so they are not read as
  // results.
  const settling =
    movements.isPlaceholderData || searchText.trim() !== settledSearch
  const viewDefinition =
    MOVEMENT_VIEWS.find((item) => item.value === view) ?? MOVEMENT_VIEWS[0]
  const filterFields = {
    draft,
    dateRangeInvalid,
    locations: locations.data ?? [],
    variants: variants.data ?? [],
    locationPending: locations.isPending,
    variantPending: variants.isPending,
    locationError: locations.error,
    variantError: variants.error,
    onRetryLocations: () => void locations.refetch(),
    onRetryVariants: () => void variants.refetch(),
    onUpdate: (key: keyof StockMovementFilters, value: string) =>
      setDraft((current) => ({ ...current, [key]: value || undefined })),
    deviceQuery,
    deviceError,
    onDeviceQuery: (value: string) => {
      setDeviceQuery(value)
      setDeviceError(null)
    },
  }

  /**
   * The device record for the entered IMEI or serial number: undefined when
   * none is entered, null (with a plain message shown) when it cannot be
   * used.
   */
  const findDeviceId = async (): Promise<string | undefined | null> => {
    const entered = deviceQuery.replace(/\s+/g, "")
    if (!entered) return undefined
    const wanted = entered.toLowerCase()
    const loaded = devices.data?.find((device) =>
      device.identifiers.some(
        (identifier) =>
          identifier.value.replace(/\s+/g, "").toLowerCase() === wanted
      )
    )
    if (loaded) return loaded.id
    const [byImei, bySerial] = await Promise.all([
      fetchDevices({ imei: entered }),
      fetchDevices({ serial: entered }),
    ])
    const matches = new Set([...byImei, ...bySerial].map((device) => device.id))
    if (matches.size > 1) {
      setDeviceError(
        "More than one device has this serial number. Use its IMEI."
      )
      return null
    }
    const [match] = matches
    if (!match) {
      setDeviceError("No device has this IMEI or serial number.")
      return null
    }
    return match
  }

  const applyFilters = async () => {
    if (dateRangeInvalid || deviceLookupPending) return
    const sequence = deviceLookupSequence.current + 1
    deviceLookupSequence.current = sequence
    let deviceId: string | undefined | null
    setDeviceLookupPending(true)
    try {
      deviceId = await findDeviceId()
    } catch {
      if (deviceLookupSequence.current === sequence)
        setDeviceError(
          "We couldn't check this IMEI or serial number. Try again."
        )
      return
    } finally {
      if (deviceLookupSequence.current === sequence)
        setDeviceLookupPending(false)
    }
    // Clear filters while the lookup ran wins over the lookup.
    if (deviceLookupSequence.current !== sequence || deviceId === null) return
    setApplied({ ...draft, device_id: deviceId })
    setSelectedMovementId(null)
    setFiltersOpen(false)
  }

  const clearFilters = () => {
    deviceLookupSequence.current += 1
    setDeviceLookupPending(false)
    setDraft(emptyFilters)
    setDeviceQuery("")
    setDeviceError(null)
    setApplied(emptyFilters)
    setSearchText("")
    onSearchChange({ q: undefined })
    setSelectedMovementId(null)
    setFiltersOpen(false)
  }

  const clearFilterKey = (key: keyof StockMovementFilters) => {
    setDraft((current) => ({ ...current, [key]: undefined }))
    setApplied((current) => ({ ...current, [key]: undefined }))
    if (key === "device_id") {
      setDeviceQuery("")
      setDeviceError(null)
    }
    setSelectedMovementId(null)
  }

  const appliedLocation = (locations.data ?? []).find(
    (location) => location.id === applied.location_id
  )
  const appliedVariant = (variants.data ?? []).find(
    (variant) => variant.id === applied.variant_id
  )
  const chips: WorkspaceToolbarChip[] = [
    applied.from_date
      ? {
          key: "from",
          kind: "From",
          label: applied.from_date,
          clearLabel: "Clear from date filter",
          onClear: () => clearFilterKey("from_date"),
        }
      : null,
    applied.to_date
      ? {
          key: "to",
          kind: "To",
          label: applied.to_date,
          clearLabel: "Clear to date filter",
          onClear: () => clearFilterKey("to_date"),
        }
      : null,
    applied.location_id
      ? {
          key: "location",
          kind: "Location",
          label: appliedLocation
            ? locationLabel(appliedLocation)
            : "Unknown location",
          clearLabel: "Clear location filter",
          onClear: () => clearFilterKey("location_id"),
        }
      : null,
    applied.variant_id
      ? {
          key: "item",
          kind: "Item",
          label: appliedVariant
            ? `${appliedVariant.sku} · ${appliedVariant.name}`
            : "Unknown item",
          clearLabel: "Clear item filter",
          onClear: () => clearFilterKey("variant_id"),
        }
      : null,
    applied.device_id
      ? {
          key: "device",
          kind: "Device",
          label: deviceLabel(applied.device_id),
          clearLabel: "Clear device filter",
          onClear: () => clearFilterKey("device_id"),
        }
      : null,
  ].filter((chip) => chip !== null)

  const movementSheet = (
    <StockMovementSheet
      movement={selectedMovement}
      onClose={() => setSelectedMovementId(null)}
      deviceLabel={deviceLabel}
      sheetLayout={movementLayout}
      presentation={pageOpen ? "page" : "drawer"}
    />
  )

  return (
    <>
      {pageOpen ? movementSheet : null}
      <Tabs
        hidden={pageOpen}
        value={view}
        onValueChange={(value) => setView(value as MovementView)}
        className="min-w-0"
      >
        <WorkspaceToolbar
          title="Stock history"
          titleIcon={PackageReceive01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Stock history views"
              views={MOVEMENT_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={setView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "stock-history-search",
            label: "Search stock history",
            placeholder: "Find item, code, source or device",
            shortPlaceholder: "Search",
            value: searchText,
            onValueChange: setSearchText,
          }}
          filters={{
            appliedCount: activeFilterCount,
            open: filtersOpen,
            onOpenChange: setFiltersOpen,
            children: (
              <>
                <FilterFields idPrefix="movement" {...filterFields} />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void applyFilters()}
                    disabled={dateRangeInvalid || deviceLookupPending}
                  >
                    Apply filters
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={clearFilters}
                  >
                    Clear
                  </Button>
                </div>
              </>
            ),
          }}
          chips={chips}
          actions={
            <RegisterDisplayMenu<never, OptionalMovementColumn>
              columns={OPTIONAL_MOVEMENT_COLUMNS}
              hiddenColumns={registerColumns.hidden}
              onToggleColumn={registerColumns.toggle}
            />
          }
          moreLabel="More stock history actions"
          moreActions={[download]}
        />

        <section
          ref={area}
          aria-label="Stock history"
          // 16px clear of the view row's rule, as the Customers register.
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
          <QueryGate
            isPending={movements.isPending}
            error={movementsError}
            onRetry={() => void movements.refetch()}
            isRetrying={movements.isFetching}
            errorTitle="Could not load stock history"
          >
            {settling ? (
              <SettlingNote>Loading stock history…</SettlingNote>
            ) : null}
            {rows.length === 0 ? (
              settling ? null : (
                <RegisterEmpty
                  icon={PackageReceive01Icon}
                  title={
                    filtered
                      ? "No matching stock history"
                      : view === "all"
                        ? "No stock history yet"
                        : `No ${viewDefinition.label.toLocaleLowerCase("en")} yet`
                  }
                  description={
                    filtered
                      ? settledSearch
                        ? "Nothing matches this search. Try other words or clear it."
                        : "Try another date range, location, item or device, or another view."
                      : view === "all"
                        ? "Sales, purchases, stock corrections and transfers appear here."
                        : viewDefinition.description
                  }
                  filtered={filtered}
                  onClearFilters={clearFilters}
                />
              )
            ) : (
              <SettlingRows settling={settling}>
                <RecordsTable
                  density="register"
                  rows={rows}
                  columns={columns}
                  caption="Stock history"
                  onRowClick={(row) => setSelectedMovementId(row.id)}
                  selectedRowId={selectedMovement?.id}
                  columnFit
                  pinFirstColumn
                  columnMenu={registerColumns.menu}
                  pager={
                    <TablePager
                      {...pager}
                      onPageChange={(page) => {
                        setSelectedMovementId(null)
                        pager.onPageChange(page)
                      }}
                    />
                  }
                />
              </SettlingRows>
            )}
          </QueryGate>
        </section>
      </Tabs>
      {pageOpen ? null : movementSheet}
    </>
  )
}
