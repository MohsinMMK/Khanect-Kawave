import { useCallback, useMemo, useState } from "react"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { Link, useParams } from "@tanstack/react-router"
import { toast } from "sonner"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowLeft01Icon,
  Package01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { CopyableId } from "@/components/copyable-id"
import { DeviceIdentifierValue } from "@/components/device-identifier-input"
import { IconTile } from "@/components/icon-tile"
import { LoadMoreRecords } from "@/components/load-more-records"
import { MoneyText } from "@/components/money-text"
import { useRecordRecent } from "@/components/nav-memory"
import { PermissionAlert, QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { StatusDot, TextCell } from "@/components/register-cells"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { StatusBadge } from "@/components/staff-status"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  fetchDevice,
  fetchDevicePage,
  fetchProducts,
  fetchVariants,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { locationLabel } from "@/lib/location-label"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import { isBooksRole } from "@/lib/roles"
import {
  deviceIdentityLabel,
  formatIdentifier,
  staffLabel,
} from "@/lib/staff-labels"
import type { DevicePage, DeviceView, Product, Variant } from "@/lib/types"

import {
  CorrectIdentifierSheet,
  ReleaseHoldDialog,
  WriteOffDialog,
} from "./device-actions"
import {
  DEFAULT_DEVICE_TABS,
  DEVICE_COLUMN_ORDER_STORAGE_KEY,
  DEVICE_COLUMNS_STORAGE_KEY,
  DEVICE_TABS_STORAGE_KEY,
  DEVICE_VIEWS,
  deviceStatusLabel,
  deviceStatusTone,
  OPTIONAL_DEVICE_COLUMNS,
  type DeviceRegisterView,
  type OptionalDeviceColumn,
  type DevicesSearch,
} from "./device-register-search"
import { NewPurchaseSheet } from "@/features/purchases/purchase-new-sheet"

import { DeviceSideSheet } from "./device-side-sheet"

type IdentifierKind = "imei" | "serial"

type DeviceColumn =
  | "device"
  | "identifiers"
  | "sku"
  | "condition"
  | "location"
  | "status"
  | "cost"

const DEVICE_COLUMN_IDS: readonly DeviceColumn[] = [
  "device",
  "identifiers",
  "sku",
  "condition",
  "location",
  "status",
  "cost",
]

type CatalogIdentity = { name: string; context: string }

function catalogIdentity(
  device: DeviceView,
  variantsById: Map<string, Variant>,
  productsById: Map<string, Product>
): CatalogIdentity {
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

function deviceColumns({
  identify,
  onOpen,
}: {
  identify: (device: DeviceView) => CatalogIdentity
  onOpen: (device: DeviceView) => void
}): Record<DeviceColumn, RecordsTableColumn<DeviceView>> {
  // One line per device at every width, like the customer register: phones
  // keep the item and its IMEI or serial number; the sheet holds the rest.
  return {
    device: {
      id: "device",
      header: "Device",
      cell: (row) => {
        const { name } = identify(row)
        const identity =
          row.identifiers.length > 0
            ? deviceIdentityLabel(row)
            : "No IMEI or serial number"
        return (
          <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
            <IconTile size="sm" className="size-6">
              <HugeiconsIcon
                icon={SmartPhone01Icon}
                aria-hidden="true"
                className="size-4"
              />
            </IconTile>
            <Button
              type="button"
              variant="link"
              size="text-link"
              className="max-w-full min-w-0 shrink whitespace-nowrap"
              aria-label={`Show ${name}, ${identity}`}
              title={name}
              onClick={() => onOpen(row)}
            >
              <bdi className="min-w-0 truncate">{name}</bdi>
            </Button>
          </span>
        )
      },
    },
    identifiers: {
      id: "identifiers",
      header: "IMEI or serial",
      cell: (row) =>
        row.identifiers.length > 0 ? (
          <span dir="ltr" className="block whitespace-nowrap tabular-nums">
            {formatIdentifier(row.identifiers[0])}
            {row.identifiers.length > 1 ? (
              <span className="text-muted-foreground">
                {" "}
                +{row.identifiers.length - 1}
              </span>
            ) : null}
          </span>
        ) : (
          "—"
        ),
    },
    sku: {
      id: "sku",
      header: "Item code",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => <TextCell value={identify(row).context} />,
    },
    condition: {
      id: "condition",
      header: "Condition",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => staffLabel(row.condition_at_acquisition),
    },
    location: {
      id: "location",
      header: "Location",
      hideOnMobile: true,
      hideable: true,
      cell: (row) => (
        <TextCell
          value={
            row.location_id || row.location_code || row.location_name
              ? locationLabel({
                  id: row.location_id,
                  code: row.location_code,
                  name: row.location_name,
                })
              : null
          }
        />
      ),
    },
    status: {
      id: "status",
      header: "Status",
      kind: "status",
      hideOnMobile: true,
      cell: (row) => (
        <StatusDot tone={deviceStatusTone(row.status)}>
          {deviceStatusLabel(row.status)}
        </StatusDot>
      ),
    },
    cost: {
      id: "cost",
      header: "Cost",
      numeric: true,
      width: "money",
      hideOnMobile: true,
      hideable: true,
      cell: (row) =>
        row.current_cost !== null ? (
          <MoneyText value={row.current_cost} />
        ) : (
          "—"
        ),
    },
  }
}

/**
 * `/devices`: every IMEI or serial-numbered device, like the customer
 * register. Views filter by status (kept in the URL); the search finds one
 * device by its full IMEI or serial number. A row opens the device's sheet
 * over the register (`device=<id>`). Devices enter stock through a
 * purchase; Receive device records one in a sheet here, without leaving.
 */
export function DevicesListPage({
  search,
  onSearchChange,
}: {
  search: DevicesSearch
  onSearchChange: (patch: Partial<DevicesSearch>) => void
}) {
  const { user } = useAuth()
  const canBooks = user ? isBooksRole(user.role) : false
  // Receiving a device records a purchase, so it follows that permission.
  const canReceive = canBooks && can(user, "purchase_record")
  const queryClient = useQueryClient()
  // The purchase sheet mounts on first open and keeps its draft after.
  const [receiveOpened, setReceiveOpened] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const [identifierKind, setIdentifierKind] = useState<IdentifierKind>("imei")
  const [identifier, setIdentifier] = useState("")
  const status = search.status ?? ""
  const view: DeviceRegisterView = search.status ?? "all"
  const tabs = useRegisterTabs(
    DEVICE_TABS_STORAGE_KEY,
    DEVICE_VIEWS,
    DEFAULT_DEVICE_TABS
  )
  const columnOrder = useStoredColumnOrder(
    DEVICE_COLUMN_ORDER_STORAGE_KEY,
    DEVICE_COLUMN_IDS
  )
  const columnsState = useStoredHiddenColumns(
    DEVICE_COLUMNS_STORAGE_KEY,
    OPTIONAL_DEVICE_COLUMNS.map((column) => column.id)
  )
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
  const identify = useCallback(
    (device: DeviceView) => catalogIdentity(device, variantsById, productsById),
    [variantsById, productsById]
  )
  const visibleDevices = useMemo(
    () => devices.data?.pages.flatMap((page: DevicePage) => page.items) ?? [],
    [devices.data]
  )
  const sheetRow = search.device
    ? visibleDevices.find((device) => device.id === search.device)
    : undefined
  const isFiltered = Boolean(normalizedIdentifier || status)
  const catalogIsPending =
    visibleDevices.length > 0 && (products.isPending || variants.isPending)
  const catalogUnavailable = Boolean(products.error || variants.error)

  const openRow = useCallback(
    (device: DeviceView) => onSearchChange({ device: device.id }),
    [onSearchChange]
  )

  function openView(next: DeviceRegisterView) {
    onSearchChange({ status: next === "all" ? undefined : next })
  }

  function clearFilters() {
    setIdentifier("")
    onSearchChange({ status: undefined })
  }

  const { order, move: moveColumn } = columnOrder
  const { hidden, toggle: toggleColumn } = columnsState
  const shownIds = useMemo(
    () =>
      order.filter(
        (id) =>
          (canBooks || id !== "cost") &&
          !hidden.includes(id as OptionalDeviceColumn)
      ),
    [order, canBooks, hidden]
  )
  const hideableColumns = useMemo(
    () =>
      OPTIONAL_DEVICE_COLUMNS.filter(
        (column) => canBooks || column.id !== "cost"
      ),
    [canBooks]
  )
  const columns = useMemo(() => {
    const byId = deviceColumns({ identify, onOpen: openRow })
    return shownIds.map((id) => byId[id])
  }, [identify, openRow, shownIds])
  // The device list has no sort on the server, so columns only move and
  // hide; Display brings a hidden column back.
  const columnMenu: RecordsTableColumnMenu = {
    onSort: () => {},
    onMove: (id, offset) => moveColumn(id as DeviceColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalDeviceColumn
      toggleColumn(column, false)
      const label =
        OPTIONAL_DEVICE_COLUMNS.find((item) => item.id === column)?.label ??
        "Column"
      toast(`${label} hidden.`, {
        description: "Show it again from Display.",
        action: {
          label: "Show again",
          onClick: () => toggleColumn(column, true),
        },
      })
    },
  }
  const total = visibleDevices.length

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Tabs
        value={view}
        onValueChange={(value) => openView(value as DeviceRegisterView)}
      >
        <WorkspaceToolbar
          title="Devices"
          titleIcon={SmartPhone01Icon}
          viewRow
          view={
            <RegisterViewTabs
              label="Device views"
              views={DEVICE_VIEWS}
              tabs={tabs.tabs}
              active={view}
              onOpen={openView}
              onAdd={tabs.add}
              onRemove={tabs.remove}
            />
          }
          search={{
            id: "device-identifier-search",
            label: "Search by IMEI or serial number",
            placeholder: `Search full ${identifierKind === "imei" ? "IMEI" : "serial"} number…`,
            shortPlaceholder: "Search",
            value: identifier,
            onValueChange: setIdentifier,
            onClear: () => setIdentifier(""),
          }}
          actions={
            <RegisterDisplayMenu<never, OptionalDeviceColumn>
              columns={hideableColumns}
              hiddenColumns={hidden}
              onToggleColumn={toggleColumn}
            />
          }
          filters={{
            appliedCount: identifierKind === "serial" ? 1 : 0,
            onClear: () => setIdentifierKind("imei"),
            children: (
              <Field>
                <FieldLabel htmlFor="device-identifier-kind">
                  Search by
                </FieldLabel>
                <AppSelect
                  id="device-identifier-kind"
                  value={identifierKind}
                  onChange={(value) =>
                    setIdentifierKind(value === "serial" ? "serial" : "imei")
                  }
                  placeholder="Search by"
                  options={[
                    { value: "imei", label: "IMEI" },
                    { value: "serial", label: "Serial" },
                  ]}
                />
              </Field>
            ),
          }}
          chips={
            identifierKind === "serial"
              ? [
                  {
                    key: "search-by",
                    kind: "Search by",
                    label: "Serial",
                    clearLabel: "Search by IMEI instead",
                    onClear: () => setIdentifierKind("imei"),
                  },
                ]
              : []
          }
          primaryAction={
            canReceive
              ? {
                  label: "Receive device",
                  shortLabel: "Receive",
                  onClick: () => {
                    setReceiveOpened(true)
                    setReceiveOpen(true)
                  },
                }
              : null
          }
          moreActions={[
            {
              label:
                identifierKind === "imei"
                  ? "Search by serial number"
                  : "Search by IMEI",
              onSelect: () =>
                setIdentifierKind(
                  identifierKind === "imei" ? "serial" : "imei"
                ),
            },
            ...(canBooks
              ? [
                  { label: "Purchases", render: <Link to="/purchases" /> },
                  {
                    label: "Purchase orders",
                    render: <Link to="/purchase-orders" />,
                  },
                ]
              : []),
          ]}
        />
        <section
          aria-label="Devices"
          className="flex min-w-0 flex-col gap-4 pt-4"
        >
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
                      : canReceive
                        ? "Use Receive device to add devices to stock. Search an IMEI or serial number to find one device."
                        : "Devices enter stock through Purchases. Search an IMEI or serial number to find one device."}
                  </EmptyDescription>
                </EmptyHeader>
                {isFiltered ? (
                  <EmptyContent>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            ) : (
              <>
                {catalogUnavailable ? (
                  <p className="text-sm text-muted-foreground" role="status">
                    Item names could not be loaded. Reload the page to see them.
                  </p>
                ) : null}
                <RecordsTable
                  density="register"
                  dividers={false}
                  rows={visibleDevices}
                  columns={columns}
                  caption="Devices"
                  emptyTitle="No devices"
                  emptyDescription=""
                  onRowClick={openRow}
                  selectedRowId={search.device}
                  columnMenu={columnMenu}
                  columnFit
                  pinFirstColumn
                  footer={`${total.toLocaleString("en")} loaded ${total === 1 ? "device" : "devices"}`}
                />
              </>
            )}
            <LoadMoreRecords
              hasMore={Boolean(devices.hasNextPage)}
              pending={devices.isFetchingNextPage}
              onLoad={() => void devices.fetchNextPage()}
              label="Load more devices"
              pendingLabel="Loading devices…"
            />
            {devices.isFetchNextPageError ? (
              <p role="alert" className="text-sm text-destructive">
                More devices could not be loaded. Use Load more devices to
                retry.
              </p>
            ) : null}
          </QueryGate>
        </section>
      </Tabs>
      <DeviceSideSheet
        deviceId={search.device}
        row={sheetRow}
        identify={identify}
        canBooks={canBooks}
        onClose={() => onSearchChange({ device: undefined })}
      />
      {receiveOpened ? (
        <NewPurchaseSheet
          open={receiveOpen}
          onOpenChange={setReceiveOpen}
          onSaved={() =>
            void queryClient.invalidateQueries({
              queryKey: keys.devicePages(filter),
            })
          }
        />
      ) : null}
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
      <WorkspaceToolbar
        title={device.data ? deviceIdentityLabel(device.data) : "Device"}
        titleProps={{ compact: true, wrapOnPhone: true }}
        leading={
          <Link
            to="/devices"
            aria-label="Back to devices"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              aria-hidden="true"
              className="rtl:rotate-180"
            />
          </Link>
        }
        primaryAction={
          canBooks && device.data
            ? {
                label: "Correct IMEI or serial number",
                onClick: () => setCorrectOpen(true),
              }
            : null
        }
        moreActions={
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
            : []
        }
      />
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
