import { RecordPanel } from "@/components/ui/record-panel"
import { RegisterPagination } from "@/components/register-pagination"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import {
  ArrowRight01Icon,
  Cancel01Icon,
  Download04Icon,
  FilterHorizontalIcon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { download } from "@/features/accounting/accounting-model"
import {
  fetchDevices,
  fetchInventoryLocations,
  fetchStockMovements,
  fetchStockMovementsCsv,
  fetchVariants,
} from "@/lib/api"
import { businessQueryKey } from "@/lib/session-runtime"
import { useAuth } from "@/lib/auth"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type {
  InventoryLocation,
  StockMovement,
  StockMovementFilters,
  Variant,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import { locationLabel } from "@/lib/location-label"

import {
  EVENT_KINDS,
  formatOccurredAt,
  movementDirection,
  movementLabel,
  movementLocation,
  movementQuantity,
} from "./stock-movement-display"
import { StockMovementDetails } from "./stock-movement-details"

const emptyFilters: StockMovementFilters = {}
const DETAIL_PANE_BREAKPOINT = 1280
const DESKTOP_FILTER_BREAKPOINT = 768

function subscribeDetailPane(onChange: () => void) {
  const query = window.matchMedia(`(min-width: ${DETAIL_PANE_BREAKPOINT}px)`)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function useHasDetailPane() {
  return useSyncExternalStore(
    subscribeDetailPane,
    () => window.innerWidth >= DETAIL_PANE_BREAKPOINT,
    () => false
  )
}

function subscribeDesktopFilters(onChange: () => void) {
  const query = window.matchMedia(`(min-width: ${DESKTOP_FILTER_BREAKPOINT}px)`)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function useHasDesktopFilters() {
  return useSyncExternalStore(
    subscribeDesktopFilters,
    () => window.innerWidth >= DESKTOP_FILTER_BREAKPOINT,
    () => false
  )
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
    <div className="grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-4">
      {locationError ? (
        <div className="md:col-span-2 lg:col-span-4">
          <ErrorAlert
            error={locationError}
            title="Could not load location filters"
            onRetry={onRetryLocations}
          />
        </div>
      ) : null}
      {variantError ? (
        <div className="md:col-span-2 lg:col-span-4">
          <ErrorAlert
            error={variantError}
            title="Could not load item filters"
            onRetry={onRetryVariants}
          />
        </div>
      ) : null}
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
      <Field className="min-w-0">
        <FieldLabel htmlFor={`${idPrefix}-location`}>Location</FieldLabel>
        <AppSelect
          id={`${idPrefix}-location`}
          value={draft.location_id ?? ""}
          onChange={(value) => onUpdate("location_id", value)}
          placeholder="All locations"
          clearLabel="All locations"
          disabled={locationPending || Boolean(locationError)}
          options={locations.map((item) => ({
            value: item.id,
            label: locationLabel(item),
          }))}
        />
      </Field>
      <Field className="min-w-0">
        <FieldLabel htmlFor={`${idPrefix}-kind`}>Type</FieldLabel>
        <AppSelect
          id={`${idPrefix}-kind`}
          value={draft.event_kind ?? ""}
          onChange={(value) => onUpdate("event_kind", value)}
          placeholder="All types"
          clearLabel="All types"
          options={EVENT_KINDS}
        />
      </Field>
      <Field className="min-w-0">
        <FieldLabel htmlFor={`${idPrefix}-variant`}>Item</FieldLabel>
        <AppSelect
          id={`${idPrefix}-variant`}
          value={draft.variant_id ?? ""}
          onChange={(value) => onUpdate("variant_id", value)}
          placeholder="All items"
          clearLabel="All items"
          disabled={variantPending || Boolean(variantError)}
          options={variants.map((item) => ({
            value: item.id,
            label: `${item.sku} · ${item.name}`,
          }))}
        />
      </Field>
      <Field className="min-w-0" data-invalid={Boolean(deviceError)}>
        <FieldLabel htmlFor={`${idPrefix}-device`}>
          IMEI or serial number
        </FieldLabel>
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
          <FieldError id={`${idPrefix}-device-error`}>{deviceError}</FieldError>
        ) : null}
      </Field>
      {dateRangeInvalid ? (
        <p className="text-sm text-destructive md:col-span-2 lg:col-span-4">
          From date cannot be after to date.
        </p>
      ) : null}
    </div>
  )
}

function MovementRegister({
  rows,
  selectedId,
  onSelect,
  filtered,
  onClearFilters,
  deviceLabel,
}: {
  rows: StockMovement[]
  selectedId: string | null
  onSelect: (row: StockMovement) => void
  filtered: boolean
  onClearFilters: () => void
  deviceLabel: (deviceId: string) => string
}) {
  if (rows.length === 0) {
    return (
      <Empty
        kind={filtered ? "no-results" : "nothing-yet"}
        className="min-h-64"
      >
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>
            {filtered ? "No matching stock history" : "No stock history yet"}
          </EmptyTitle>
          <EmptyDescription>
            {filtered
              ? "Try another date range, location, type, item or device."
              : "Sales, purchases, stock corrections and transfers appear here."}
          </EmptyDescription>
        </EmptyHeader>
        {filtered ? (
          <EmptyContent>
            <Button type="button" variant="outline" onClick={onClearFilters}>
              Clear filters
            </Button>
          </EmptyContent>
        ) : null}
      </Empty>
    )
  }

  return (
    <RecordPanel
      aria-label="Stock history"
      render={<section />}
      className="min-w-0"
    >
      <div className="hidden grid-cols-[6rem_6.5rem_minmax(8rem,1fr)_4.25rem_6rem_7.5rem] gap-2 border-b px-3 py-3 text-xs font-medium text-muted-foreground xl:grid 2xl:grid-cols-[6rem_6.5rem_minmax(8rem,1fr)_6rem_4.25rem_6rem_7.5rem]">
        <span>Date (Qatar time)</span>
        <span>Type</span>
        <span>Item</span>
        <span className="hidden 2xl:block">Location</span>
        <span className="text-end">Quantity</span>
        <span className="text-end">Value</span>
        <span>Source</span>
      </div>
      <div role="list" className="divide-y divide-border/70">
        {rows.map((row) => {
          const selected = selectedId === row.id
          const itemName = `${row.product_name} · ${row.variant_name}`
          const direction = movementDirection(row)
          return (
            <div
              key={row.id}
              role="listitem"
              className={cn(
                "relative min-w-0 transition-colors hover:bg-muted/35",
                selected && "bg-primary/5 hover:bg-primary/8"
              )}
            >
              <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto_1rem] gap-x-2 gap-y-1 px-4 py-3 xl:grid-cols-[6rem_6.5rem_minmax(8rem,1fr)_4.25rem_6rem_7.5rem] xl:items-center xl:gap-2 xl:px-3 2xl:grid-cols-[6rem_6.5rem_minmax(8rem,1fr)_6rem_4.25rem_6rem_7.5rem]">
                <button
                  type="button"
                  className="absolute inset-0 z-10 rounded-sm focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none focus-visible:ring-inset"
                  aria-label={`View stock history details for ${itemName} on ${formatOccurredAt(row.occurred_at)}`}
                  aria-pressed={selected}
                  onClick={() => onSelect(row)}
                />
                <p
                  className="col-start-1 row-start-1 min-w-0 text-xs text-muted-foreground tabular-nums xl:col-auto xl:row-auto xl:text-xs"
                  dir="ltr"
                >
                  {formatOccurredAt(row.occurred_at)}
                </p>
                <p className="col-start-1 row-start-2 min-w-0 text-sm font-medium xl:col-auto xl:row-auto xl:text-xs">
                  <span
                    className={cn(
                      "me-2 inline-block size-1.5 rounded-full align-middle",
                      direction === "in" ? "bg-success" : "bg-muted-foreground"
                    )}
                    aria-hidden="true"
                  />
                  {movementLabel(row)}
                </p>
                <div className="col-start-1 row-start-3 min-w-0 xl:col-auto xl:row-auto">
                  <p
                    className="text-sm font-medium break-words xl:text-xs"
                    dir="auto"
                  >
                    {itemName}
                  </p>
                  <p
                    className="mt-0.5 hidden truncate text-xs text-muted-foreground xl:block xl:text-xs"
                    dir="auto"
                  >
                    {row.sku}
                    {row.device_id ? ` · ${deviceLabel(row.device_id)}` : ""}
                  </p>
                </div>
                <p
                  className="hidden min-w-0 truncate text-xs text-muted-foreground 2xl:block"
                  dir="auto"
                >
                  {movementLocation(row)}
                </p>
                <div className="col-start-2 row-start-1 self-start text-end xl:col-auto xl:row-auto xl:self-center">
                  <p
                    className={cn(
                      "text-sm font-semibold tabular-nums xl:text-xs",
                      direction === "in" ? "text-primary" : "text-foreground"
                    )}
                    dir="ltr"
                  >
                    {movementQuantity(row)}
                  </p>
                  <p
                    className="mt-0.5 text-xs text-muted-foreground tabular-nums xl:hidden"
                    dir="ltr"
                  >
                    <MoneyText value={row.value_amount} />
                  </p>
                </div>
                <p
                  className="hidden text-end text-xs tabular-nums xl:block"
                  dir="ltr"
                >
                  <MoneyText value={row.value_amount} />
                </p>
                <div className="col-span-2 col-start-1 row-start-4 min-w-0 text-xs text-muted-foreground xl:col-auto xl:col-span-1 xl:row-auto">
                  {row.document_id ? (
                    <Link
                      to="/documents/$documentId"
                      params={{ documentId: row.document_id }}
                      className="relative z-20 inline-flex min-h-7 items-center whitespace-nowrap text-primary underline underline-offset-4 hover:text-primary/80"
                    >
                      {row.document_number ?? "Document"}
                    </Link>
                  ) : (
                    <span>
                      {row.document_type
                        ? staffLabel(row.document_type)
                        : "No document"}
                    </span>
                  )}
                  <span className="ms-2 xl:hidden" dir="auto">
                    · {movementLocation(row)}
                  </span>
                </div>
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  size={16}
                  strokeWidth={1.7}
                  className="col-start-3 row-start-2 self-center text-muted-foreground xl:hidden rtl:rotate-180"
                  aria-hidden="true"
                />
              </div>
            </div>
          )
        })}
      </div>
    </RecordPanel>
  )
}

export function StockMovementsWorkspace() {
  const { user } = useAuth()
  const hasDetailPane = useHasDetailPane()
  const hasDesktopFilters = useHasDesktopFilters()
  const [draft, setDraft] = useState<StockMovementFilters>(emptyFilters)
  const [applied, setApplied] = useState<StockMovementFilters>(emptyFilters)
  const [cursor, setCursor] = useState<string | undefined>()
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false)
  const [detailDrawerOpen, setDetailDrawerOpen] = useState(false)
  const [selectedMovementId, setSelectedMovementId] = useState<string | null>(
    null
  )
  const [exportError, setExportError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  // Staff filter by IMEI or serial number; the request still sends the
  // matching device's record (device_id). The loaded device list holds at
  // most 200 devices, so a number not found there is looked up exactly.
  const [deviceQuery, setDeviceQuery] = useState("")
  const [deviceError, setDeviceError] = useState<string | null>(null)
  const [deviceLookupPending, setDeviceLookupPending] = useState(false)
  const deviceLookupSequence = useRef(0)
  const dateRangeInvalid = Boolean(
    draft.from_date && draft.to_date && draft.from_date > draft.to_date
  )

  useEffect(() => {
    const desktopFilters = window.matchMedia(
      `(min-width: ${DESKTOP_FILTER_BREAKPOINT}px)`
    )
    const detailPane = window.matchMedia(
      `(min-width: ${DETAIL_PANE_BREAKPOINT}px)`
    )
    const closeFilterDrawer = () => {
      if (desktopFilters.matches) setFilterDrawerOpen(false)
    }
    const closeDetailDrawer = () => {
      if (detailPane.matches) setDetailDrawerOpen(false)
    }
    desktopFilters.addEventListener("change", closeFilterDrawer)
    detailPane.addEventListener("change", closeDetailDrawer)
    return () => {
      desktopFilters.removeEventListener("change", closeFilterDrawer)
      detailPane.removeEventListener("change", closeDetailDrawer)
    }
  }, [])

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
  const deviceLabel = (deviceId: string) =>
    devices.data
      ?.find((device) => device.id === deviceId)
      ?.identifiers.map((identifier) => identifier.value)
      .join(" · ") || "Device"
  const requestFilters = { ...applied, cursor, limit: 50 }
  const movements = useQuery({
    queryKey: keys.stockMovements(requestFilters),
    queryFn: () => fetchStockMovements(requestFilters),
    enabled: user?.role !== "cashier",
  })

  if (user?.role === "cashier") {
    return (
      <Empty kind="read-only" className="min-h-64">
        <EmptyHeader>
          <EmptyTitle>Stock history is restricted</EmptyTitle>
          <EmptyDescription>
            An owner or accountant can view inventory costs and values.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const rows = movements.data?.rows ?? []
  const selectedMovement =
    rows.find((row) => row.id === selectedMovementId) ?? rows[0] ?? null
  const activeFilterCount = Object.values(applied).filter(Boolean).length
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
    setCursor(undefined)
    setApplied({ ...draft, device_id: deviceId })
    setSelectedMovementId(null)
    setDetailDrawerOpen(false)
    setFilterDrawerOpen(false)
  }

  const clearFilters = () => {
    deviceLookupSequence.current += 1
    setDeviceLookupPending(false)
    setDraft(emptyFilters)
    setDeviceQuery("")
    setDeviceError(null)
    setApplied(emptyFilters)
    setCursor(undefined)
    setSelectedMovementId(null)
    setDetailDrawerOpen(false)
    setFilterDrawerOpen(false)
  }

  const exportCsv = async () => {
    setExportError(null)
    setExporting(true)
    try {
      download(
        "stock-history.csv",
        await fetchStockMovementsCsv({ ...applied, limit: 100 })
      )
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : "Could not export stock history."
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Stock history"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
      />

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="flex-1 justify-center md:flex-none"
          aria-expanded={filterDrawerOpen}
          onClick={() => setFilterDrawerOpen((current) => !current)}
        >
          <HugeiconsIcon
            icon={FilterHorizontalIcon}
            size={18}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          {hasDesktopFilters && filterDrawerOpen ? "Hide filters" : "Filters"}
          {activeFilterCount ? ` · ${activeFilterCount}` : ""}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="flex-1 justify-center md:flex-none"
          onClick={() => void exportCsv()}
          disabled={exporting}
          aria-label="Export first 100 rows as CSV"
        >
          <HugeiconsIcon
            icon={Download04Icon}
            size={18}
            strokeWidth={1.8}
            aria-hidden="true"
          />
          {exporting ? "Exporting" : "Export CSV"}
        </Button>
      </div>

      {hasDesktopFilters && filterDrawerOpen ? (
        <section aria-label="Stock history filters" className="min-w-0">
          <FilterFields idPrefix="movement" {...filterFields} />
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              onClick={() => void applyFilters()}
              disabled={dateRangeInvalid || deviceLookupPending}
            >
              Apply filters
            </Button>
            <Button type="button" variant="outline" onClick={clearFilters}>
              Clear
            </Button>
          </div>
        </section>
      ) : null}

      {!hasDesktopFilters ? (
        <Drawer
          open={filterDrawerOpen}
          onOpenChange={setFilterDrawerOpen}
          showSwipeHandle
        >
          <DrawerContent className="max-h-[90dvh] min-h-0 w-full [--drawer-inset:0px]">
            <DrawerHeader variant="toolbar">
              <div>
                <DrawerTitle variant="toolbar">
                  Filter stock history
                </DrawerTitle>
                <DrawerDescription className="sr-only">
                  Choose filters for the stock history.
                </DrawerDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close filters"
                onClick={() => setFilterDrawerOpen(false)}
              >
                <HugeiconsIcon
                  icon={Cancel01Icon}
                  size={18}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </Button>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              <FilterFields idPrefix="movement-mobile" {...filterFields} />
            </div>
            <div className="flex shrink-0 gap-2 border-t bg-background px-5 py-4">
              <Button
                type="button"
                className="flex-1"
                onClick={() => void applyFilters()}
                disabled={dateRangeInvalid || deviceLookupPending}
              >
                Apply filters
              </Button>
              <Button type="button" variant="outline" onClick={clearFilters}>
                Clear
              </Button>
            </div>
          </DrawerContent>
        </Drawer>
      ) : null}

      {exportError ? (
        <Alert variant="destructive">
          <AlertTitle>Export failed</AlertTitle>
          <AlertDescription>{exportError}</AlertDescription>
        </Alert>
      ) : null}

      <QueryGate
        isPending={movements.isPending}
        error={movements.error}
        onRetry={() => void movements.refetch()}
        isRetrying={movements.isFetching}
        errorTitle="Could not load stock history"
      >
        <div
          className={cn(
            "grid min-w-0 items-start gap-4",
            hasDetailPane &&
              selectedMovement &&
              "xl:grid-cols-[minmax(0,1fr)_19rem]"
          )}
        >
          <div className="min-w-0">
            <MovementRegister
              rows={rows}
              selectedId={selectedMovement?.id ?? null}
              onSelect={(row) => {
                setSelectedMovementId(row.id)
                if (!hasDetailPane) setDetailDrawerOpen(true)
              }}
              filtered={activeFilterCount > 0}
              onClearFilters={clearFilters}
              deviceLabel={deviceLabel}
            />
            {rows.length > 0 ? (
              <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>
                  {rows.length} {rows.length === 1 ? "entry" : "entries"} on
                  this page
                </span>
                <RegisterPagination
                  label="Stock history pages"
                  canNext={Boolean(movements.data?.next_cursor)}
                  pending={movements.isFetching}
                  nextLabel="Next page"
                  onNext={() => {
                    setSelectedMovementId(null)
                    setDetailDrawerOpen(false)
                    setCursor(movements.data?.next_cursor ?? undefined)
                  }}
                />
              </div>
            ) : null}
          </div>
          {hasDetailPane ? (
            <StockMovementDetails
              movement={selectedMovement}
              wide
              open={false}
              onClose={() => setDetailDrawerOpen(false)}
              deviceLabel={deviceLabel}
            />
          ) : null}
        </div>
      </QueryGate>
      {!hasDetailPane ? (
        <StockMovementDetails
          movement={selectedMovement}
          wide={false}
          open={detailDrawerOpen}
          onClose={() => setDetailDrawerOpen(false)}
          deviceLabel={deviceLabel}
        />
      ) : null}
    </div>
  )
}
