import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { RecordPanel } from "@/components/ui/record-panel"
import { SearchField } from "@/components/search-field"
import { SimpleWorkspaceHeader } from "@/components/simple-workspace-header"
import {
  CenteredWorkspaceHeader,
  SectionTitle,
} from "@/components/workspace-heading"
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Package01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMemo, useState, useSyncExternalStore } from "react"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useParams } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { CopyableId } from "@/components/copyable-id"
import { DeviceIdentifierValue } from "@/components/device-identifier-input"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { PageHeader } from "@/components/page-header"
import { PeriodField } from "@/components/period-field"
import { PermissionAlert, QueryGate } from "@/components/query-state"
import { StatusBadge } from "@/components/staff-status"
import { SidebarTrigger } from "@/components/ui/sidebar"
import {
  deviceIdentityLabel,
  formatIdentifier,
  staffLabel,
} from "@/lib/staff-labels"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  correctIdentifier,
  fetchDevice,
  fetchDevicePage,
  fetchProducts,
  fetchVariants,
  releaseDeviceHold,
  writeOffDevice,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { DevicePage, DeviceView, Product, Variant } from "@/lib/types"
import { cn } from "@/lib/utils"

import { DeviceRegisterDetails } from "./device-register-details"

type IdentifierKind = "imei" | "serial"

type DeviceStatusSection = {
  value: string
  label: string
  description: string
  indicatorClassName: string
  defaultOpen: boolean
}

const DEVICE_STATUS_SECTIONS: DeviceStatusSection[] = [
  {
    value: "available",
    label: "Available",
    description: "Devices in stock and available for sale.",
    indicatorClassName: "bg-success",
    defaultOpen: true,
  },
  {
    value: "return_hold",
    label: "Awaiting inspection",
    description: "Returned by a customer and waiting for checks.",
    indicatorClassName: "bg-warning",
    defaultOpen: true,
  },
  {
    value: "sold",
    label: "Sold",
    description: "Devices that have been sold.",
    indicatorClassName: "bg-muted-foreground",
    defaultOpen: false,
  },
  {
    value: "written_off",
    label: "Written off",
    description: "Devices no longer in use.",
    indicatorClassName: "bg-destructive",
    defaultOpen: false,
  },
]

const DEFAULT_OPEN_DEVICE_STATUSES = new Set(
  DEVICE_STATUS_SECTIONS.filter((section) => section.defaultOpen).map(
    (section) => section.value
  )
)

const DEVICE_DETAIL_PANE_BREAKPOINT = 1280

function subscribeDeviceDetailPane(onChange: () => void) {
  const query = window.matchMedia(
    `(min-width: ${DEVICE_DETAIL_PANE_BREAKPOINT}px)`
  )
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function useHasDeviceDetailPane() {
  return useSyncExternalStore(
    subscribeDeviceDetailPane,
    () => window.innerWidth >= DEVICE_DETAIL_PANE_BREAKPOINT,
    () => false
  )
}

function catalogIdentity(
  device: DeviceView,
  variantsById: Map<string, Variant>,
  productsById: Map<string, Product>
) {
  const variant = variantsById.get(device.variant_id)
  const product = variant ? productsById.get(variant.product_id) : undefined
  if (!variant || !product) {
    return {
      name: "Unknown item",
      context: "",
    }
  }
  const itemName = [product.name, variant.name]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(" ")
  const brand = product.brand.trim()
  return {
    name:
      brand &&
      !itemName.toLocaleLowerCase().startsWith(brand.toLocaleLowerCase())
        ? `${brand} ${itemName}`
        : itemName,
    context: variant.sku,
  }
}

export function DevicesListPage() {
  const { user } = useAuth()
  const canBooks = user ? isBooksRole(user.role) : false
  const hasDetailPane = useHasDeviceDetailPane()
  const [identifierKind, setIdentifierKind] = useState<IdentifierKind>("imei")
  const [identifier, setIdentifier] = useState("")
  const [status, setStatus] = useState("")
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null)
  const [compactSelection, setCompactSelection] = useState(false)
  const [openStatuses, setOpenStatuses] = useState<Set<string>>(
    () => new Set(DEFAULT_OPEN_DEVICE_STATUSES)
  )
  const [filteredDisclosure, setFilteredDisclosure] = useState<{
    key: string
    collapsedStatuses: Set<string>
  }>(() => ({ key: "", collapsedStatuses: new Set() }))
  const normalizedIdentifier = identifier.trim()
  const filter = `${identifierKind}|${normalizedIdentifier}|${status}`
  const devices = useInfiniteQuery({
    queryKey: keys.devicePages(filter),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: DevicePage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchDevicePage({
        imei:
          identifierKind === "imei"
            ? normalizedIdentifier || undefined
            : undefined,
        serial:
          identifierKind === "serial"
            ? normalizedIdentifier || undefined
            : undefined,
        status: status || undefined,
        cursor: pageParam,
      }),
  })
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const productsById = useMemo(
    () =>
      new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data]
  )
  const variantsById = useMemo(
    () =>
      new Map((variants.data ?? []).map((variant) => [variant.id, variant])),
    [variants.data]
  )
  const visibleDevices = useMemo(
    () => devices.data?.pages.flatMap((page: DevicePage) => page.items) ?? [],
    [devices.data]
  )
  // An explicit selection resolves only that ID. When the selected record is
  // absent from the current results the pane stays unavailable instead of
  // falling back to another row. Only an untouched (null) selection keeps
  // the wide initial first-row default.
  const selectedDevice =
    selectedDeviceId === null
      ? hasDetailPane
        ? (visibleDevices[0] ?? null)
        : null
      : hasDetailPane || compactSelection
        ? (visibleDevices.find((device) => device.id === selectedDeviceId) ??
          null)
        : null
  const explicitDeviceMissing =
    hasDetailPane && selectedDeviceId !== null && selectedDevice === null
  // Compact layouts have no unavailable pane, so a loaded result set without
  // the selected record closes the sheet for good. A later refresh that
  // returns the record must not reopen it without a fresh row tap.
  if (
    compactSelection &&
    !hasDetailPane &&
    devices.data !== undefined &&
    selectedDevice === null
  ) {
    setCompactSelection(false)
  }
  const selectedIdentity = selectedDevice
    ? catalogIdentity(selectedDevice, variantsById, productsById)
    : null
  const statusSections = useMemo(() => {
    const rowsByStatus = new Map<string, DeviceView[]>()
    for (const device of visibleDevices) {
      const rows = rowsByStatus.get(device.status) ?? []
      rows.push(device)
      rowsByStatus.set(device.status, rows)
    }
    const knownValues = new Set(
      DEVICE_STATUS_SECTIONS.map((section) => section.value)
    )
    const unknownSections = Array.from(rowsByStatus.keys())
      .filter((value) => !knownValues.has(value))
      .sort()
      .map((value) => ({
        value,
        label: staffLabel(value),
        description: "Devices with this status.",
        indicatorClassName: "bg-muted-foreground",
        defaultOpen: true,
      }))
    return [...DEVICE_STATUS_SECTIONS, ...unknownSections]
      .map((section) => ({
        ...section,
        devices: rowsByStatus.get(section.value) ?? [],
      }))
      .filter(
        (section) =>
          section.devices.length > 0 ||
          (!normalizedIdentifier && !status && !section.defaultOpen)
      )
  }, [visibleDevices, normalizedIdentifier, status])
  const isFiltered = Boolean(normalizedIdentifier || status)
  const catalogIsPending =
    visibleDevices.length > 0 && (products.isPending || variants.isPending)
  const catalogUnavailable = Boolean(products.error || variants.error)

  function isStatusOpen(value: string) {
    if (isFiltered) {
      return !(
        filteredDisclosure.key === filter &&
        filteredDisclosure.collapsedStatuses.has(value)
      )
    }
    return (
      openStatuses.has(value) ||
      !DEVICE_STATUS_SECTIONS.some((section) => section.value === value)
    )
  }

  function setStatusOpen(value: string, open: boolean) {
    if (isFiltered) {
      setFilteredDisclosure((current) => {
        const collapsedStatuses = new Set(
          current.key === filter ? current.collapsedStatuses : []
        )
        if (open) collapsedStatuses.delete(value)
        else collapsedStatuses.add(value)
        return { key: filter, collapsedStatuses }
      })
      return
    }
    setOpenStatuses((current) => {
      const next = new Set(current)
      if (open) next.add(value)
      else next.delete(value)
      return next
    })
  }

  function clearFilters() {
    setIdentifier("")
    setStatus("")
    setSelectedDeviceId(null)
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Devices"
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden" />
        }
        trailing={
          <div className="ms-auto flex items-center gap-3">
            {canBooks ? (
              <Button
                nativeButton={false}
                role="link"
                size="header-action"
                render={<Link to="/purchases" search={{ create: true }} />}
              >
                Receive device
              </Button>
            ) : null}
            <time
              className="ms-auto hidden text-sm text-foreground/70 md:block"
              dir="ltr"
            >
              {new Intl.DateTimeFormat("en-GB", {
                day: "numeric",
                month: "long",
                year: "numeric",
                timeZone: "Asia/Qatar",
                // oxlint-disable-next-line react/purity -- Today's date label; a re-render that moves to a new day should show it.
              }).format(new Date())}
            </time>
          </div>
        }
      />
      <div className="grid min-w-0 gap-2 xl:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1.5fr)] xl:items-center">
        <Field className="min-w-0">
          <FieldLabel htmlFor="device-identifier-search" className="sr-only">
            Search by IMEI or serial number
          </FieldLabel>
          <SearchField
            id="device-identifier-search"
            value={identifier}
            onValueChange={(value) => {
              setIdentifier(value)
              setSelectedDeviceId(null)
            }}
            placeholder={`Search full ${identifierKind === "imei" ? "IMEI" : "serial"} number…`}
            clearLabel="Clear search"
          />
        </Field>
        <div className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 xl:contents">
          <Field className="min-w-0">
            <FieldLabel htmlFor="device-identifier-kind" className="sr-only">
              Search by
            </FieldLabel>
            <AppSelect
              id="device-identifier-kind"
              value={identifierKind}
              onChange={(value) => {
                setIdentifierKind(value === "serial" ? "serial" : "imei")
                setSelectedDeviceId(null)
              }}
              placeholder="Search by"
              options={[
                { value: "imei", label: "IMEI" },
                { value: "serial", label: "Serial" },
              ]}
            />
          </Field>
          <Tabs
            value={status || "all"}
            className="min-w-0"
            onValueChange={(value) => {
              setStatus(value === "all" ? "" : String(value))
              setSelectedDeviceId(null)
            }}
          >
            <TabsList
              aria-label="Filter devices by status"
              variant="scroll-filter"
              className="w-full max-w-full justify-start overflow-x-auto"
            >
              <TabsTrigger value="all">All</TabsTrigger>
              {DEVICE_STATUS_SECTIONS.map((section) => (
                <TabsTrigger key={section.value} value={section.value}>
                  {section.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>
      <QueryGate
        isPending={devices.isPending || catalogIsPending}
        error={devices.isFetchNextPageError ? null : devices.error}
        onRetry={() => void devices.refetch()}
        isRetrying={devices.isFetching}
        errorTitle="Could not load devices"
        recovery="Devices could not be loaded. Check the connection and try again."
      >
        {visibleDevices.length === 0 ? (
          <Empty
            className="min-h-64"
            kind={isFiltered ? "no-results" : "nothing-yet"}
          >
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {isFiltered ? "No matching devices" : "No devices"}
              </EmptyTitle>
              <EmptyDescription>
                {isFiltered
                  ? "Try another exact IMEI or serial number, or status."
                  : "Devices enter stock through Purchases. Search an IMEI or serial number to find one device."}
              </EmptyDescription>
            </EmptyHeader>
            {isFiltered ? (
              <EmptyContent>
                <Button type="button" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <div className="flex flex-col gap-4">
            {catalogUnavailable ? (
              <p className="text-sm text-muted-foreground" role="status">
                Item names could not be loaded. Reload the page to see them.
              </p>
            ) : null}
            <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
              <RecordPanel aria-label="Device register" className="min-w-0">
                <div className="hidden min-h-11 grid-cols-[minmax(0,1.2fr)_minmax(0,1.15fr)_minmax(0,.8fr)_minmax(0,.7fr)_1rem] items-center gap-3 border-b px-4 text-xs font-medium xl:grid">
                  <span>Product / item</span>
                  <span>IMEI / serial</span>
                  <span>Item code</span>
                  <span>{canBooks ? "Condition / cost" : "Condition"}</span>
                  <span className="sr-only">Inspect</span>
                </div>
                {statusSections.map((section) => {
                  const open = isStatusOpen(section.value)
                  return (
                    <Collapsible
                      key={section.value}
                      open={open}
                      onOpenChange={(nextOpen) =>
                        setStatusOpen(section.value, nextOpen)
                      }
                      variant="register-row"
                    >
                      <CollapsibleTrigger
                        aria-label={`${open ? "Collapse" : "Expand"} ${section.label} (${section.devices.length})`}
                        variant="register-row"
                      >
                        <HugeiconsIcon
                          icon={ArrowDown01Icon}
                          size={18}
                          strokeWidth={2}
                          className={cn(
                            "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                            !open && "-rotate-90 rtl:rotate-90"
                          )}
                          aria-hidden="true"
                        />
                        <span
                          className={cn(
                            "size-2.5 shrink-0 rounded-full",
                            section.indicatorClassName
                          )}
                          aria-hidden="true"
                        />
                        <span className="text-sm font-medium sm:text-base">
                          {section.label}
                        </span>
                        <Badge variant="outline">
                          {section.devices.length}
                        </Badge>
                        <span className="ms-auto hidden text-xs text-muted-foreground lg:block">
                          {section.description}
                        </span>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div>
                          {section.devices.map((device) => {
                            const identity = catalogIdentity(
                              device,
                              variantsById,
                              productsById
                            )
                            const accessibleIdentifier =
                              device.identifiers.length > 0
                                ? deviceIdentityLabel(device)
                                : "No IMEI or serial number"
                            const active = selectedDevice?.id === device.id
                            return (
                              <button
                                key={device.id}
                                type="button"
                                aria-label={`Inspect ${identity.name}, ${accessibleIdentifier}`}
                                aria-pressed={active}
                                onClick={() => {
                                  setSelectedDeviceId(device.id)
                                  setCompactSelection(!hasDetailPane)
                                }}
                                className={cn(
                                  "group/row grid w-full min-w-0 grid-cols-[minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-1 border-t px-4 py-3 text-start transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.15fr)_minmax(0,.8fr)_minmax(0,.7fr)_1rem] xl:gap-y-0",
                                  active && "bg-primary/8 hover:bg-primary/12"
                                )}
                              >
                                <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-3 xl:col-auto xl:row-auto">
                                  <IconTile size="sm">
                                    <HugeiconsIcon
                                      icon={SmartPhone01Icon}
                                      size={20}
                                      strokeWidth={1.6}
                                      aria-hidden="true"
                                    />
                                  </IconTile>
                                  <span
                                    className="min-w-0 font-medium break-words"
                                    dir="auto"
                                  >
                                    {identity.name}
                                  </span>
                                </span>
                                <span className="col-start-1 row-start-2 min-w-0 ps-12 text-xs text-muted-foreground xl:col-auto xl:row-auto xl:ps-0 xl:text-sm">
                                  {device.identifiers.length > 0
                                    ? device.identifiers.map((identifier) => (
                                        <span
                                          key={identifier.id}
                                          className="block break-words tabular-nums"
                                          dir="ltr"
                                        >
                                          {formatIdentifier(identifier)}
                                        </span>
                                      ))
                                    : "No IMEI or serial number recorded"}
                                </span>
                                <span className="col-start-1 row-start-3 min-w-0 ps-12 text-xs break-all text-muted-foreground xl:col-auto xl:row-auto xl:ps-0">
                                  <span className="xl:hidden">Item code: </span>
                                  <bdi>{identity.context || "Unavailable"}</bdi>
                                </span>
                                <span className="col-start-1 row-start-4 flex min-w-0 flex-wrap gap-x-2 ps-12 text-xs text-muted-foreground xl:col-auto xl:row-auto xl:block xl:ps-0 xl:text-sm">
                                  <span>
                                    {staffLabel(
                                      device.condition_at_acquisition
                                    )}
                                  </span>
                                  {canBooks ? (
                                    <span className="tabular-nums xl:block xl:text-xs">
                                      {device.current_cost !== null ? (
                                        <MoneyText
                                          value={device.current_cost}
                                        />
                                      ) : (
                                        "Cost unavailable"
                                      )}
                                    </span>
                                  ) : null}
                                </span>
                                <span
                                  className="col-start-2 row-span-4 row-start-1 justify-self-end text-muted-foreground transition-transform group-hover/row:translate-x-0.5 xl:col-auto xl:row-auto rtl:group-hover/row:-translate-x-0.5"
                                  aria-hidden="true"
                                >
                                  <HugeiconsIcon
                                    icon={ArrowRight01Icon}
                                    size={18}
                                    strokeWidth={1.8}
                                    className="rtl:rotate-180"
                                  />
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  )
                })}
              </RecordPanel>
              <DeviceRegisterDetails
                device={selectedDevice}
                productName={selectedIdentity?.name ?? ""}
                sku={selectedIdentity?.context ?? ""}
                canViewCost={canBooks}
                wide={hasDetailPane}
                onClose={() => {
                  setSelectedDeviceId(null)
                  setCompactSelection(false)
                }}
              />
              {explicitDeviceMissing ? (
                <RecordPanel
                  aria-label="Selected device details"
                  render={<aside />}
                  className="flex min-h-[30rem] min-w-0 flex-col"
                >
                  <div className="shrink-0 border-b px-4 py-4 sm:px-6">
                    <SectionTitle>Device details</SectionTitle>
                  </div>
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <HugeiconsIcon
                          icon={SmartPhone01Icon}
                          aria-hidden="true"
                        />
                      </EmptyMedia>
                      <EmptyTitle>Selected device unavailable</EmptyTitle>
                      <EmptyDescription>
                        This device is no longer in the current results. Choose
                        a listed record to inspect it.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </RecordPanel>
              ) : null}
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>
                {visibleDevices.length} loaded{" "}
                {visibleDevices.length === 1 ? "device" : "devices"}
              </span>
              <LoadMoreRecords
                hasMore={Boolean(devices.hasNextPage)}
                pending={devices.isFetchingNextPage}
                onLoad={() => void devices.fetchNextPage()}
                label="Load more devices"
                pendingLabel="Loading devices…"
              />
              <span>Devices enter stock through Purchases.</span>
            </footer>
            {devices.isFetchNextPageError ? (
              <p role="alert" className="text-sm text-destructive">
                More devices could not be loaded. Use Load more devices to
                retry.
              </p>
            ) : null}
          </div>
        )}
      </QueryGate>
    </div>
  )
}

export function DeviceDetailPage() {
  const { deviceId } = useParams({ from: "/_app/devices/$deviceId" })
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const device = useQuery({
    queryKey: keys.device(deviceId),
    queryFn: () => fetchDevice(deviceId),
  })
  const canBooks = user ? isBooksRole(user.role) : false
  const [correctOpen, setCorrectOpen] = useState(false)
  const [holdOpen, setHoldOpen] = useState(false)
  const [writeOffOpen, setWriteOffOpen] = useState(false)
  // An opened device joins the sidebar's Recent list once it has loaded.
  useRecordRecent(
    device.data
      ? {
          href: `/devices/${device.data.id}`,
          label: deviceIdentityLabel(device.data),
          kind: "device",
        }
      : null
  )

  return (
    <div className="flex flex-col gap-6">
      <SimpleWorkspaceHeader title="Devices" />
      <div className="flex items-start gap-3">
        <Button
          variant="outline"
          size="icon"
          className="size-12 shrink-0 [&_svg]:size-6"
          aria-label="Back to devices"
          render={<Link to="/devices" />}
        >
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            aria-hidden="true"
            className="rtl:rotate-180"
          />
        </Button>
        <div className="min-w-0 flex-1">
          <PageHeader
            title={device.data ? deviceIdentityLabel(device.data) : "Device"}
            level={2}
            primaryAction={
              canBooks && device.data ? (
                <Button type="button" onClick={() => setCorrectOpen(true)}>
                  Correct IMEI or serial number
                </Button>
              ) : null
            }
            secondaryActions={
              canBooks && device.data
                ? [
                    ...(device.data.status === "return_hold"
                      ? [
                          {
                            label: "Release for sale",
                            onSelect: () => setHoldOpen(true),
                          },
                        ]
                      : []),
                    {
                      label: "Write off",
                      onSelect: () => setWriteOffOpen(true),
                    },
                  ]
                : undefined
            }
          />
        </div>
      </div>
      <QueryGate isPending={device.isPending} error={device.error}>
        {device.data ? (
          <>
            <div className="flex flex-wrap gap-2">
              <StatusBadge value={device.data.status} />
              <StatusBadge value={device.data.condition_at_acquisition} />
            </div>
            {canBooks ? (
              <p className="text-sm">
                Current cost{" "}
                {device.data.current_cost ? (
                  <MoneyText value={device.data.current_cost} />
                ) : (
                  "—"
                )}
                . Acquisition{" "}
                {device.data.acquisition_cost ? (
                  <MoneyText value={device.data.acquisition_cost} />
                ) : (
                  "—"
                )}
                .
              </p>
            ) : null}
            <ul className="list-disc ps-4 text-sm">
              {device.data.identifiers.map((item) => (
                <li key={item.id}>
                  <span>
                    {item.identifier_type === "imei" ? "IMEI" : "Serial"}:{" "}
                  </span>
                  <DeviceIdentifierValue
                    value={item.value}
                    label={`${item.identifier_type === "imei" ? "IMEI" : "serial"} ${item.value}`}
                  />
                  {item.manufacturer_scope
                    ? ` (${item.manufacturer_scope})`
                    : null}
                </li>
              ))}
            </ul>
            <CopyableId value={device.data.id} label="Support reference" />
            <div className="text-sm">
              <p className="font-medium">Warranty history</p>
              {(device.data.warranties ?? []).length === 0 ? (
                <p className="text-muted-foreground">No warranty yet.</p>
              ) : (
                <ul className="list-disc ps-4">
                  {(device.data.warranties ?? []).map((row) => (
                    <li key={row.id}>
                      <StatusBadge value={row.status} /> {row.starts_on ?? "—"}–
                      {row.ends_on ?? "—"}
                      <CopyableId value={row.id} label="Support reference" />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canBooks ? (
              <>
                <CorrectIdentifierSheet
                  device={device.data}
                  open={correctOpen}
                  onOpenChange={setCorrectOpen}
                  onSaved={async () => {
                    void queryClient.invalidateQueries({
                      queryKey: keys.device(deviceId),
                    })
                    setCorrectOpen(false)
                  }}
                />
                <ReleaseHoldDialog
                  device={device.data}
                  open={holdOpen}
                  onOpenChange={setHoldOpen}
                  onSaved={async () => {
                    void queryClient.invalidateQueries({
                      queryKey: keys.device(deviceId),
                    })
                    setHoldOpen(false)
                  }}
                />
                <WriteOffDialog
                  device={device.data}
                  open={writeOffOpen}
                  onOpenChange={setWriteOffOpen}
                  onSaved={async () => {
                    void queryClient.invalidateQueries({
                      queryKey: keys.device(deviceId),
                    })
                    setWriteOffOpen(false)
                  }}
                />
              </>
            ) : (
              <PermissionAlert action="correct IMEI or serial numbers or write off" />
            )}
          </>
        ) : null}
      </QueryGate>
    </div>
  )
}

function CorrectIdentifierSheet({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const [identifierId, setIdentifierId] = useState("")
  const [newValue, setNewValue] = useState("")
  const [scope, setScope] = useState("")
  const [reason, setReason] = useState("")
  const correct = useMutation({
    mutationFn: () =>
      correctIdentifier(device.id, {
        identifier_id: identifierId,
        new_value: newValue,
        manufacturer_scope: scope || null,
        reason,
      }),
    onSuccess: async () => {
      toast.success("IMEI or serial number corrected")
      await onSaved()
    },
  })
  const dirty = Boolean(identifierId || newValue || scope || reason)

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Correct IMEI or serial number"
      description="This correction is recorded. Each IMEI must be unique; serial numbers must be unique per brand."
      dirty={dirty}
      pending={correct.isPending}
      footer={
        <Button
          type="button"
          disabled={correct.isPending}
          onClick={() => correct.mutate()}
        >
          Save correction
        </Button>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="ident-id">IMEI or serial number</FieldLabel>
          <AppSelect
            id="ident-id"
            value={identifierId}
            onChange={setIdentifierId}
            placeholder="Select IMEI or serial number"
            options={device.identifiers.map((item) => ({
              value: item.id,
              label: formatIdentifier(item),
            }))}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ident-new">New value</FieldLabel>
          <Input
            id="ident-new"
            value={newValue}
            onChange={(event) => setNewValue(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ident-scope">
            Brand (for serial numbers)
          </FieldLabel>
          <Input
            id="ident-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ident-reason">Reason</FieldLabel>
          <Input
            id="ident-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        {correct.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(correct.error)}
          </p>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}

function ReleaseHoldDialog({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const release = useMutation({
    mutationFn: () => releaseDeviceHold(device.id),
    onSuccess: async () => {
      toast.success("Device released for sale")
      await onSaved()
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Release for sale</DialogTitle>
          <DialogDescription>
            {deviceIdentityLabel(device)} becomes available for sale. This is
            not a write-off.
          </DialogDescription>
        </DialogHeader>
        {release.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(release.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Keep waiting
          </Button>
          <Button
            type="button"
            disabled={release.isPending}
            onClick={() => release.mutate()}
          >
            Release for sale
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WriteOffDialog({
  device,
  open,
  onOpenChange,
  onSaved,
}: {
  device: DeviceView
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => Promise<void>
}) {
  const [periodId, setPeriodId] = useState("")
  const writeOffKey = useIdempotencyKey("wo")
  const writeOff = useMutation({
    mutationFn: () =>
      writeOffDevice(device.id, {
        idempotency_key: writeOffKey.key,
        period_id: periodId,
      }),
    onSuccess: async (document) => {
      toast.success(`Write-off ${document.doc_number}`)
      writeOffKey.rotate()
      await onSaved()
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (writeOff.isPending) {
          return
        }
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Write off device</DialogTitle>
          <DialogDescription>
            Writes off {deviceIdentityLabel(device)} as a shop expense. This is
            not a customer return. The current cost is shown before you save.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <p className="text-sm">
            Current cost{" "}
            {device.current_cost ? (
              <MoneyText value={device.current_cost} />
            ) : (
              "—"
            )}
            .
          </p>
          <PeriodField id="wo-period" value={periodId} onChange={setPeriodId} />
          <FieldDescription>
            If it fails, try again — it won't be saved twice.
          </FieldDescription>
          {writeOff.error ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(writeOff.error)}
            </p>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={writeOff.isPending}
            onClick={() => onOpenChange(false)}
          >
            Keep device
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={writeOff.isPending || !periodId}
            onClick={() => writeOff.mutate()}
          >
            Write off
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
