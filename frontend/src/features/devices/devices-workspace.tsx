import { useCallback, useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "@/lib/toast"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Package01Icon,
  SmartPhone01Icon,
  BarCode01Icon,
  Search01Icon,
  ShoppingBag01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { RegisterContent } from "@/components/register-content"
import { FilterChoice } from "@/components/filter-fields"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { useSheetLayout } from "@/components/record-sheet-model"
import { QueryGate } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import {
  RecordLinkCell,
  StatusDot,
  TextCell,
} from "@/components/register-cells"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import { RegisterViewTabs } from "@/components/register-view-tabs"
import { SettlingRows } from "@/components/settling-rows"
import { TablePager } from "@/components/table-pager"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { fetchDevicePage } from "@/lib/api"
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
import { useUrlSearchText } from "@/lib/use-url-search-text"
import {
  deviceIdentityLabel,
  formatIdentifier,
  staffLabel,
  deviceStatusLabel,
} from "@/lib/staff-labels"
import { useCursorPages, useTablePageSize } from "@/lib/register-state"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  collectPages,
  exportColumnsFromTable,
  numberCell,
} from "@/lib/export-table"
import type { DeviceView } from "@/lib/types"

import {
  DEFAULT_DEVICE_TABS,
  DEVICE_COLUMN_ORDER_STORAGE_KEY,
  DEVICE_COLUMNS_STORAGE_KEY,
  DEVICE_TABS_STORAGE_KEY,
  DEVICE_VIEWS,
  OPTIONAL_DEVICE_COLUMNS,
  type DeviceIdentifierKind,
  type DeviceRegisterView,
  type OptionalDeviceColumn,
  type DevicesSearch,
} from "./device-register-search"
import { statusTone } from "@/lib/status-tones"
import { RegisterEmpty } from "@/components/register-empty"
import { NewPurchaseSheet } from "@/features/purchases/purchase-new-sheet"

import { catalogIdentity } from "./device-identity"
import { DEVICE_LAYOUT_STORAGE_KEY, DeviceSideSheet } from "./device-side-sheet"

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

function deviceColumns({
  onOpen,
}: {
  onOpen: (device: DeviceView) => void
}): Record<DeviceColumn, RecordsTableColumn<DeviceView>> {
  // One line per device at every width, like the customer register: phones
  // keep the item and its IMEI or serial number; the sheet holds the rest.
  return {
    device: {
      id: "device",
      header: "Device",
      media: () => (
        <IconTile size="xs">
          <HugeiconsIcon
            icon={SmartPhone01Icon}
            aria-hidden="true"
            className="size-4"
          />
        </IconTile>
      ),
      cell: (row) => {
        const { name } = catalogIdentity(row)
        const identity =
          row.identifiers.length > 0
            ? deviceIdentityLabel(row)
            : "No IMEI or serial number"
        return (
          <RecordLinkCell
            label={name}
            accessibleLabel={`Show ${name}, ${identity}`}
            onOpen={() => onOpen(row)}
          />
        )
      },
    },
    identifiers: {
      id: "identifiers",
      header: "IMEI or serial",
      // Every number on the device, not only the first the table shows.
      exportValue: (row) =>
        row.identifiers.map((identifier) => identifier.value).join(" | "),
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
      hideable: true,
      cell: (row) => <TextCell value={row.sku} />,
    },
    condition: {
      id: "condition",
      header: "Condition",
      hideable: true,
      cell: (row) => staffLabel(row.condition_at_acquisition),
    },
    location: {
      id: "location",
      header: "Location",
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
      cell: (row) => (
        <StatusDot tone={statusTone("device", row.status)}>
          {deviceStatusLabel(row.status)}
        </StatusDot>
      ),
    },
    cost: {
      id: "cost",
      header: "Cost",
      numeric: true,
      width: "money",
      hideable: true,
      exportValue: (row) => numberCell(row.current_cost),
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
 * register. Views filter by status; the search finds one device by its full
 * IMEI or serial number (`q`, `by`), and `item` keeps one catalog item's
 * devices, all kept in the URL. A row opens the device's sheet over the
 * register (`device=<id>`). Devices enter stock through a purchase; Receive
 * device records one in a sheet here, without leaving.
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
  const sheetLayout = useSheetLayout(DEVICE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  // Receiving a device records a purchase, so it follows that permission.
  const canReceive = canBooks && can(user, "purchase_record")
  const queryClient = useQueryClient()
  // The purchase sheet mounts on first open and keeps its draft after.
  const [receiveOpened, setReceiveOpened] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const identifierKind: DeviceIdentifierKind = search.by ?? "imei"
  const setIdentifierKind = (kind: DeviceIdentifierKind) =>
    onSearchChange({ by: kind === "serial" ? "serial" : undefined })
  // The box shows typing at once; the look-up waits until it settles in
  // the URL, so a 15-digit IMEI is one request, not fifteen.
  const urlQuery = search.q ?? ""
  const [identifier, setIdentifier] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )
  const item = search.item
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
  const normalizedIdentifier = urlQuery.trim()
  const filter = `${identifierKind}|${normalizedIdentifier}|${status}|${item ?? ""}`
  const size = useTablePageSize("kawave.devices.page-size")
  const { area } = size
  const {
    query: devices,
    error: devicesError,
    rows: visibleDevices,
    settling,
    pager,
  } = useCursorPages<DeviceView>({
    queryKey: keys.devicePages(filter),
    size,
    label: "Device pages",
    fetchPage: (cursor, limit, signal) =>
      fetchDevicePage(
        {
          imei:
            identifierKind === "imei"
              ? normalizedIdentifier || undefined
              : undefined,
          serial:
            identifierKind === "serial"
              ? normalizedIdentifier || undefined
              : undefined,
          status: status || undefined,
          variant_id: item,
          cursor,
          limit,
        },
        signal
      ).then((page) => ({ ...page, rows: page.items })),
  })
  const sheetRow = search.device
    ? visibleDevices.find((device) => device.id === search.device)
    : undefined
  // The view is not a filter: an empty Sold view is simply empty.
  const isFiltered = Boolean(normalizedIdentifier || item)
  // The item filter's chip names the item from its own devices; before
  // they load (or when it has none) it stays generic.
  const itemRow = item
    ? visibleDevices.find((device) => device.variant_id === item)
    : undefined
  const itemName = itemRow ? catalogIdentity(itemRow).name : "Chosen item"

  const openRow = useCallback(
    (device: DeviceView) => onSearchChange({ device: device.id }),
    [onSearchChange]
  )

  function openView(next: DeviceRegisterView) {
    onSearchChange({ status: next === "all" ? undefined : next })
  }

  function clearFilters() {
    setIdentifier("")
    onSearchChange({ q: undefined, item: undefined })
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
    const byId = deviceColumns({ onOpen: openRow })
    return shownIds.map((id) => byId[id])
  }, [openRow, shownIds])
  const download = useRegisterDownload({
    name: "Devices",
    columns: useMemo(() => exportColumnsFromTable(columns), [columns]),
    load: (limit) =>
      collectPages<DeviceView, string>({
        limit,
        fetchPage: async (cursor, pageSize) => {
          const page = await fetchDevicePage({
            imei:
              identifierKind === "imei"
                ? normalizedIdentifier || undefined
                : undefined,
            serial:
              identifierKind === "serial"
                ? normalizedIdentifier || undefined
                : undefined,
            status: status || undefined,
            variant_id: item,
            cursor,
            limit: pageSize,
          })
          return { rows: page.items, next: page.next_cursor }
        },
      }),
  })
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
            onClear: () => {
              setIdentifier("")
              onSearchChange({ q: undefined })
            },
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
              <FilterChoice
                id="device-identifier-kind"
                icon={BarCode01Icon}
                label="Search by"
                value={identifierKind}
                onChange={(value) =>
                  setIdentifierKind(value === "serial" ? "serial" : "imei")
                }
                options={[
                  { value: "imei", label: "IMEI" },
                  { value: "serial", label: "Serial" },
                ]}
              />
            ),
          }}
          chips={[
            ...(item
              ? [
                  {
                    key: "item",
                    kind: "Item",
                    label: itemName,
                    clearLabel: "Clear item filter",
                    onClear: () => onSearchChange({ item: undefined }),
                  },
                ]
              : []),
            ...(identifierKind === "serial"
              ? [
                  {
                    key: "search-by",
                    kind: "Search by",
                    label: "Serial",
                    clearLabel: "Search by IMEI instead",
                    onClear: () => setIdentifierKind("imei"),
                  },
                ]
              : []),
          ]}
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
            download,
            {
              label:
                identifierKind === "imei"
                  ? "Search by serial number"
                  : "Search by IMEI",
              icon: Search01Icon,
              onSelect: () =>
                setIdentifierKind(
                  identifierKind === "imei" ? "serial" : "imei"
                ),
            },
            ...(canBooks
              ? [
                  {
                    label: "Purchases",
                    icon: ShoppingBag01Icon,
                    render: <Link to="/purchases" />,
                  },
                  {
                    label: "Purchase orders",
                    icon: Task01Icon,
                    render: <Link to="/purchase-orders" />,
                  },
                ]
              : []),
          ]}
        />
        <RegisterContent ref={area} aria-label="Devices">
          <QueryGate
            isPending={devices.isPending}
            error={devicesError}
            onRetry={() => void devices.refetch()}
            isRetrying={devices.isFetching}
            errorTitle="Could not load devices"
            recovery="Devices could not be loaded. Check the connection and try again."
          >
            {visibleDevices.length === 0 ? (
              <RegisterEmpty
                icon={Package01Icon}
                title={isFiltered ? "No matching devices" : "No devices"}
                description={
                  isFiltered
                    ? normalizedIdentifier
                      ? "Try another exact IMEI or serial number."
                      : "This item has no devices yet."
                    : undefined
                }
                filtered={isFiltered}
                onClearFilters={clearFilters}
                // Devices arrive through a purchase, so the steps are for
                // people who can record one.
                steps={
                  canReceive
                    ? [
                        "onboarding.empty.devices.1",
                        "onboarding.empty.devices.2",
                      ]
                    : undefined
                }
              />
            ) : (
              <SettlingRows settling={settling}>
                <RecordsTable
                  density="register"
                  rows={visibleDevices}
                  columns={columns}
                  caption="Devices"
                  onRowClick={openRow}
                  selectedRowId={search.device}
                  columnMenu={columnMenu}
                  columnFit
                  pinFirstColumn
                  pager={<TablePager {...pager} />}
                />
              </SettlingRows>
            )}
          </QueryGate>
        </RegisterContent>
      </Tabs>
      <DeviceSideSheet
        deviceId={search.device}
        row={sheetRow}
        canBooks={canBooks}
        sheetLayout={sheetLayout}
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
