import { HugeiconsIcon } from "@hugeicons/react"
import {
  BarCode01Icon,
  CheckmarkCircle02Icon,
  Location01Icon,
  Money03Icon,
  SmartPhone01Icon,
  SparklesIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  copyAs,
  makeView,
  viewRules,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseRule,
  type DatabaseView,
} from "@/components/database/database-model"
import { statusOptions } from "@/components/database/database-status"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { locationLabel } from "@/lib/location-label"
import { formatMoney } from "@/lib/money"
import {
  deviceIdentityLabel,
  deviceStatusLabel,
  formatIdentifier,
  staffLabel,
} from "@/lib/staff-labels"
import type { DeviceView } from "@/lib/types"

import { catalogIdentity } from "./device-identity"
import { DEVICE_STATUSES, type DeviceStatus } from "./device-register-search"

/*
 * The Devices register as a shared database (DESIGN.md "Database views"):
 * its columns, the Status filter, the Status and Condition boards and the
 * views it starts with. A device's status and numbers come from purchases,
 * sales, returns and corrections, so every cell only shows. The server
 * filters by one status and by the shop's own device properties
 * (`cp_filter`); it has no sort, so the columns offer none, and every
 * other rule narrows the loaded devices only.
 */

export const DEVICE_VIEWS_STORAGE_KEY = "kawave.devices.views.v1"

export const DEVICE_STATUS_OPTIONS: readonly DatabaseOption[] = statusOptions(
  "device",
  DEVICE_STATUSES,
  deviceStatusLabel
)

const CONDITIONS = ["new", "used", "refurbished"] as const

const CONDITION_OPTIONS: readonly DatabaseOption[] = CONDITIONS.map(
  (condition) => ({ value: condition, label: staffLabel(condition) })
)

const SECONDARY_COLUMNS = ["condition", "location"]
// The card's subtitle already shows the IMEI or serial number.
const CARD_HIDDEN = [
  ...SECONDARY_COLUMNS,
  "identifiers",
  "sku",
  "status",
  "cost",
]

export const DEFAULT_DEVICE_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All devices",
    layout: "table",
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "available",
    name: deviceStatusLabel("available"),
    layout: "table",
    filters: { status: ["available"] },
    hidden: SECONDARY_COLUMNS,
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "status",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: CARD_HIDDEN,
  }),
  makeView({
    id: "sold",
    name: deviceStatusLabel("sold"),
    layout: "table",
    filters: { status: ["sold"] },
    hidden: SECONDARY_COLUMNS,
  }),
]

function isDeviceStatus(value: unknown): value is DeviceStatus {
  return DEVICE_STATUSES.some((status) => status === value)
}

/**
 * The one status a view's Status rules ask for, when the server can take
 * them: no saved Status filter (that takes the server's one status
 * itself), no Or rule (an Or group cannot be split), and every Status rule
 * "is any of" the same single status. Otherwise they all narrow the
 * loaded devices.
 */
function ruleStatus(view: DatabaseView): DeviceStatus | undefined {
  if (view.filters.status?.length) return undefined
  const rules = viewRules(view)
  if (rules.some((rule) => rule.or)) return undefined
  const statuses = new Set(
    rules.filter((rule) => rule.column === "status").map(singleStatus)
  )
  const [one] = statuses
  return statuses.size === 1 ? one : undefined
}

/**
 * Whether the server can apply a Status rule (`serverRuleColumns`'
 * `serves`): see `ruleStatus`.
 */
export function deviceStatusServed(
  rule: DatabaseRule,
  view: DatabaseView
): boolean {
  return rule.column === "status" && ruleStatus(view) !== undefined
}

function singleStatus(rule: DatabaseRule): DeviceStatus | undefined {
  if (rule.op !== "any_of") return undefined
  if (!Array.isArray(rule.value) || rule.value.length !== 1) return undefined
  const [value] = rule.value
  return isDeviceStatus(value) ? value : undefined
}

/**
 * The status a view asks the server for, if any: the saved Status filter,
 * else its Status rules' one status when `columns` (the view's) mark
 * Status served.
 */
export function deviceStatusOf(
  view: DatabaseView,
  columns: readonly DatabaseColumn<DeviceView>[] = []
): DeviceStatus | undefined {
  const saved = view.filters.status?.[0]
  if (saved) return isDeviceStatus(saved) ? saved : undefined
  const status = columns.find((column) => column.id === "status")
  return status?.serverFilter ? ruleStatus(view) : undefined
}

export function deviceFilters(): DatabaseFilter[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      anyLabel: "Any status",
      options: DEVICE_STATUS_OPTIONS,
    },
  ]
}

const STATUS_LOCKED = "Status changes through sales, returns and corrections"

export function deviceGroups(): DatabaseGroup<DeviceView>[] {
  return [
    {
      id: "status",
      label: "Status",
      icon: CheckmarkCircle02Icon,
      options: DEVICE_STATUS_OPTIONS,
      of: (row) => row.status,
      locked: STATUS_LOCKED,
    },
    {
      id: "condition",
      label: "Condition",
      icon: SparklesIcon,
      options: CONDITION_OPTIONS,
      of: (row) => row.condition_at_acquisition,
      locked: "Condition is recorded when the device is bought",
    },
  ]
}

function deviceLocation(row: DeviceView) {
  return row.location_id || row.location_code || row.location_name
    ? locationLabel({
        id: row.location_id,
        code: row.location_code,
        name: row.location_name,
      })
    : ""
}

/** The device's numbers as one line: the first, then how many more. */
function deviceIdentifiers(row: DeviceView) {
  if (!row.identifiers.length) return null
  return (
    <span dir="ltr" className="tabular-nums">
      {formatIdentifier(row.identifiers[0])}
      {row.identifiers.length > 1 ? (
        <span className="text-muted-foreground">
          {" "}
          +{row.identifiers.length - 1}
        </span>
      ) : null}
    </span>
  )
}

function deviceTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={SmartPhone01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

/**
 * Every Devices column. Costs are a books figure, so only the owner and
 * accountant see them.
 */
export function deviceColumns({
  books,
}: {
  books: boolean
}): DatabaseColumn<DeviceView>[] {
  return copyAs(
    "device",
    [
      {
        id: "device",
        label: "Device",
        icon: SmartPhone01Icon,
        width: 280,
        type: "text",
        title: true,
        value: (row) => catalogIdentity(row).name,
        cell: (row, wrapped) => (
          <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
            {deviceTile()}
            <DatabaseTextCell
              title
              value={catalogIdentity(row).name}
              label="Device"
              wrapped={wrapped}
            />
          </span>
        ),
      },
      {
        id: "identifiers",
        label: "IMEI or serial",
        icon: BarCode01Icon,
        width: 200,
        type: "identifier",
        // Every number on the device, not only the first the cell shows.
        value: (row) =>
          row.identifiers.map((identifier) => identifier.value).join(" | "),
        preview: (row) => deviceIdentifiers(row),
        cell: (row) => (
          <DatabaseReadCell>{deviceIdentifiers(row)}</DatabaseReadCell>
        ),
      },
      {
        id: "sku",
        label: "Item code",
        icon: Tag01Icon,
        width: 160,
        type: "identifier",
        value: (row) => row.sku,
        cell: (row, wrapped) => (
          <DatabaseReadCell wrapped={wrapped}>
            <bdi>{row.sku}</bdi>
          </DatabaseReadCell>
        ),
      },
      {
        id: "condition",
        label: "Condition",
        icon: SparklesIcon,
        width: 140,
        type: "select",
        options: CONDITION_OPTIONS,
        group: "condition",
        value: (row) => row.condition_at_acquisition,
        preview: (row) => staffLabel(row.condition_at_acquisition),
        cell: (row, wrapped) => (
          <DatabaseSelectCell
            readOnly
            value={row.condition_at_acquisition}
            label="Condition"
            options={CONDITION_OPTIONS}
            wrapped={wrapped}
          />
        ),
      },
      {
        id: "location",
        label: "Location",
        icon: Location01Icon,
        width: 180,
        type: "text",
        value: deviceLocation,
        cell: (row, wrapped) => (
          <DatabaseReadCell wrapped={wrapped}>
            {deviceLocation(row)}
          </DatabaseReadCell>
        ),
      },
      {
        id: "status",
        label: "Status",
        icon: CheckmarkCircle02Icon,
        width: 170,
        type: "status",
        options: DEVICE_STATUS_OPTIONS,
        // The server filters one status (`deviceStatusServed`); other
        // Status rules narrow the loaded devices.
        filter: "status",
        group: "status",
        hint: STATUS_LOCKED,
        value: (row) => row.status,
        preview: (row) => deviceStatusLabel(row.status),
        cell: (row, wrapped) => (
          <DatabaseSelectCell
            readOnly
            value={row.status}
            label="Status"
            options={DEVICE_STATUS_OPTIONS}
            wrapped={wrapped}
          />
        ),
      },
      ...(books
        ? [
            {
              id: "cost",
              label: "Cost",
              icon: Money03Icon,
              width: 140,
              type: "money",
              numeric: true,
              money: true,
              format: (value: number) => formatMoney(String(value)),
              value: (row: DeviceView) =>
                row.current_cost === null ? null : Number(row.current_cost),
              preview: (row: DeviceView) =>
                row.current_cost === null ? null : (
                  <MoneyText value={row.current_cost} />
                ),
              cell: (row: DeviceView) => (
                <DatabaseReadCell numeric>
                  {row.current_cost === null ? null : (
                    <MoneyText value={row.current_cost} />
                  )}
                </DatabaseReadCell>
              ),
            } satisfies DatabaseColumn<DeviceView>,
          ]
        : []),
    ],
    DEVICE_COPY_FIELDS
  )
}

/** How a device reads on a card or a list row. */
export function deviceFace(row: DeviceView): DatabaseFace {
  return {
    title: catalogIdentity(row).name,
    leading: deviceTile(),
    subtitle: row.identifiers.length
      ? deviceIdentityLabel(row)
      : "No IMEI or serial number",
    muted: row.status === "written_off",
  }
}

/** The name screen readers give a row ("Select Galaxy S24, 3569…"). */
export function deviceRowLabel(row: DeviceView) {
  const { name } = catalogIdentity(row)
  return row.identifiers.length ? `${name}, ${deviceIdentityLabel(row)}` : name
}

/**
 * The built-in columns the owner may turn into properties of the shop's
 * own (Change type), by the server's field name.
 */
const DEVICE_COPY_FIELDS: Record<string, string> = {
  condition: "condition",
  location: "location",
  sku: "sku",
}
