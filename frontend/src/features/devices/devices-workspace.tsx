import { useMemo, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  Package01Icon,
  Search01Icon,
  ShoppingBag01Icon,
  SmartPhone01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { customLanes } from "@/components/database/database-custom-properties"
import type {
  DatabaseColumn,
  DatabaseRule,
  DatabaseView,
} from "@/components/database/database-model"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { NewPurchaseSheet } from "@/features/purchases/purchase-new-sheet"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type { DeviceView } from "@/lib/types"

import {
  DEFAULT_DEVICE_VIEWS,
  DEVICE_VIEWS_STORAGE_KEY,
  deviceColumns,
  deviceFace,
  deviceFilters,
  deviceGroups,
  deviceRowLabel,
  deviceStatusServed,
} from "./device-database"
import {
  DEVICE_LEGACY_LINKS,
  type DeviceIdentifierKind,
  type DeviceStatus,
  type DevicesSearch,
} from "./device-register-search"
import {
  deviceQueryOf,
  type DeviceQuery,
  devicePagesKey,
  deviceRegisterKey,
  fetchDevices,
  useLoadedItemName,
} from "./device-register-query"
import { DEVICE_LAYOUT_STORAGE_KEY, DeviceSideSheet } from "./device-side-sheet"

const LANE_PAGE_SIZE = 25

const deviceId = (row: DeviceView) => row.id
const deviceWrittenOff = (row: DeviceView) => row.status === "written_off"
/** The server takes a Status rule when the view's status is one it filters. */
const deviceRuleServed = (
  rule: DatabaseRule,
  _column: DatabaseColumn<DeviceView>,
  view: DatabaseView
) => deviceStatusServed(rule, view)

/**
 * `/devices`: every IMEI or serial-numbered device on the shared database
 * page (`DatabaseRegisterPage`). Saved views keep their status filter,
 * grouping and columns in this browser; the server does the status filter
 * and the search for one full IMEI or serial number (`q`, `by`), and
 * `item` keeps one catalog item's devices. A device's status and numbers
 * change through purchases, sales, returns and corrections, so its cells
 * only show. A row opens the device in the side peek (`device=<id>`), or
 * its full page. Devices enter stock through a purchase; Receive device
 * records one in the purchase sheet here, without leaving.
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
  const navigate = useNavigate()
  // The purchase sheet mounts on first open and keeps its draft after.
  const [receiveOpened, setReceiveOpened] = useState(false)
  const [receiveOpen, setReceiveOpen] = useState(false)
  const kind: DeviceIdentifierKind = search.by ?? "imei"
  const setKind = (next: DeviceIdentifierKind) =>
    onSearchChange({ by: next === "serial" ? "serial" : undefined })
  const item = search.item
  const itemName = useLoadedItemName(item)
  const receive = () => {
    setReceiveOpened(true)
    setReceiveOpen(true)
  }

  const columns = useMemo(() => deviceColumns({ books: canBooks }), [canBooks])
  // A status changes through sales, returns and corrections, so cards do
  // not move between lanes.
  const lanes = useMemo(
    () => ({
      status: (query: DeviceQuery, option: { value: string }) =>
        !query.status || query.status === option.value
          ? { ...query, status: option.value as DeviceStatus }
          : null,
    }),
    []
  )
  const filters = useMemo(() => deviceFilters(), [])
  const groups = useMemo(() => deviceGroups(), [])

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Devices",
        icon: SmartPhone01Icon,
        moreLabel: "More device actions",
        noun: ["device", "devices"],
        views: {
          storageKey: DEVICE_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_DEVICE_VIEWS,
          firstGroup: "status",
        },
        columns,
        // The shop's own device properties follow the built-in columns;
        // whoever manages stock sets their values. The server filters by
        // them (`cp_filter`) but cannot sort the cursor pages by them, so
        // they take no sort here. Status is served when the server can
        // take its rule.
        customProperties: {
          kind: "device",
          canWrite: can(user, "stock_manage"),
          serves: deviceRuleServed,
          sortable: false,
          lanes: customLanes,
        },
        filters,
        groups,
        rowId: deviceId,
        rowLabel: deviceRowLabel,
        face: deviceFace,
        rowMuted: deviceWrittenOff,
        search: {
          label: "Search by IMEI or serial number",
          placeholder: `Search full ${kind === "imei" ? "IMEI" : "serial"} number…`,
          scan: true,
          // The search takes one kind of number, the camera reads either. A
          // shop may keep an IMEI without its check digit or with the software
          // version, and shorter digits may be either, so the choice stands.
          onScan: (code) => {
            if (/^\d{14,16}$/.test(code)) setKind("imei")
            else if (!/^\d+$/.test(code)) setKind("serial")
          },
        },
        source: (columnsOf) => ({
          kind: "cursor",
          queryOf: (view, identifier) =>
            deviceQueryOf(search, view, identifier, columnsOf(view)),
          queryKey: deviceRegisterKey,
          fetchPage: fetchDevices,
          lanes,
          lanePageSize: LANE_PAGE_SIZE,
        }),
        empty: {
          icon: Package01Icon,
          // A status view is a view, not a filter: an empty Sold view is
          // simply empty. The search and the item link narrow it.
          words: ({ searched }) => {
            const filtered = searched || Boolean(item)
            return {
              title: filtered ? "No matching devices" : "No devices",
              description: filtered
                ? searched
                  ? "Try another exact IMEI or serial number."
                  : "This item has no devices yet."
                : undefined,
              filtered,
              // Devices arrive through a purchase, so the steps are for
              // people who can record one.
              steps: canReceive
                ? ["onboarding.empty.devices.1", "onboarding.empty.devices.2"]
                : undefined,
            }
          },
        },
        loadError: {
          title: "Could not load devices",
          recovery:
            "Devices could not be loaded. Check the connection and try again.",
        },
      }}
      // Clear filters also drops the item link.
      url={{ search, onChange: onSearchChange, clear: { item: undefined } }}
      // An older `status=` link opens that status's view once.
      legacy={DEVICE_LEGACY_LINKS}
      record={{
        key: "device",
        layoutStorageKey: DEVICE_LAYOUT_STORAGE_KEY,
        // Full page opens the device's page as a new step, so Back returns
        // to this register as it was left.
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/devices/$deviceId",
              params: { deviceId: row.id },
            }),
        },
        render: (slot) => (
          <DeviceSideSheet
            deviceId={slot.id}
            row={slot.row}
            canBooks={canBooks}
            sheetLayout={slot.sheetLayout}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            onClose={slot.onClose}
          />
        ),
      }}
      titleBand={{
        chips: [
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
          ...(kind === "serial"
            ? [
                {
                  key: "search-by",
                  kind: "Search by",
                  label: "Serial",
                  clearLabel: "Search by IMEI instead",
                  onClear: () => setKind("imei"),
                },
              ]
            : []),
        ],
        // Devices arrive through a purchase: Receive device opens the
        // purchase sheet, so the register has no New of its own.
        primaryAction: canReceive
          ? { label: "Receive device", shortLabel: "Receive", onClick: receive }
          : null,
      }}
      moreActions={[
        {
          label: kind === "imei" ? "Search by serial number" : "Search by IMEI",
          icon: Search01Icon,
          onSelect: () => setKind(kind === "imei" ? "serial" : "imei"),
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
    >
      {receiveOpened ? (
        <NewPurchaseSheet
          open={receiveOpen}
          onOpenChange={setReceiveOpen}
          onSaved={() =>
            void queryClient.invalidateQueries({ queryKey: devicePagesKey() })
          }
        />
      ) : null}
    </DatabaseRegisterPage>
  )
}
