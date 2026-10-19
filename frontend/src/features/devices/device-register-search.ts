import {
  CheckmarkCircle02Icon,
  Clock01Icon,
  Delete02Icon,
  LeftToRightListBulletIcon,
  PackageRemoveIcon,
  ShoppingBag01Icon,
  TruckDeliveryIcon,
} from "@hugeicons/core-free-icons"

import { type StatusTone } from "@/components/register-cells"
import { type RegisterViewDefinition } from "@/components/register-view-tabs"
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import { staffLabel } from "@/lib/staff-labels"

/** The device statuses the register filters by, one view each. */
const DEVICE_STATUSES = [
  "available",
  "return_hold",
  "in_transit",
  "sold",
  "returned_to_supplier",
  "written_off",
] as const

type DeviceStatus = (typeof DEVICE_STATUSES)[number]

export type DeviceRegisterView = "all" | DeviceStatus

/** What the search box matches: a full IMEI (the default) or serial number. */
export type DeviceIdentifierKind = "imei" | "serial"

/**
 * `/devices` search params. Defaults stay out of the URL: no `status` is
 * every device; `q` is the full IMEI, or serial number with `by=serial`;
 * `item` keeps the devices of one catalog item; `device` opens that
 * device's sheet over the register.
 */
export type DevicesSearch = {
  status?: DeviceStatus
  q?: string
  by?: "serial"
  item?: string
  device?: string
}

export function validateDevicesSearch(
  search: Record<string, unknown>
): DevicesSearch {
  return {
    status: optionalSearchChoice(search.status, DEVICE_STATUSES),
    q: optionalSearchText(search.q),
    by: optionalSearchChoice(search.by, ["serial"] as const),
    item: optionalSearchText(search.item),
    device: optionalSearchText(search.device),
  }
}

/** The register's views: every device, then one per status. */
export const DEVICE_VIEWS: readonly RegisterViewDefinition<DeviceRegisterView>[] =
  [
    {
      value: "all",
      label: "All devices",
      description: "Every device the shop has recorded",
      icon: LeftToRightListBulletIcon,
    },
    {
      value: "available",
      label: "Available",
      description: "In stock and available for sale",
      icon: CheckmarkCircle02Icon,
    },
    {
      value: "return_hold",
      label: "Awaiting inspection",
      description: "Returned by a customer and waiting for checks",
      icon: Clock01Icon,
    },
    {
      value: "sold",
      label: "Sold",
      description: "Devices that have been sold",
      icon: ShoppingBag01Icon,
    },
    {
      value: "written_off",
      label: "Written off",
      description: "Devices no longer in use",
      icon: Delete02Icon,
    },
    {
      value: "in_transit",
      label: "In transit",
      description: "On the way between shops",
      icon: TruckDeliveryIcon,
    },
    {
      value: "returned_to_supplier",
      label: "Returned to supplier",
      description: "Sent back to the supplier",
      icon: PackageRemoveIcon,
    },
  ]

export const DEFAULT_DEVICE_TABS: readonly DeviceRegisterView[] = [
  "all",
  "available",
  "return_hold",
  "sold",
  "written_off",
]

export const DEVICE_TABS_STORAGE_KEY = "kawave.devices.tabs"

export const DEVICE_COLUMN_ORDER_STORAGE_KEY = "kawave.devices.column-order"

export const DEVICE_COLUMNS_STORAGE_KEY = "kawave.devices.columns"

/** The device list columns a viewer may hide from Display. */
export type OptionalDeviceColumn = "sku" | "condition" | "location" | "cost"

export const OPTIONAL_DEVICE_COLUMNS: readonly {
  id: OptionalDeviceColumn
  label: string
}[] = [
  { id: "sku", label: "Item code" },
  { id: "condition", label: "Condition" },
  { id: "location", label: "Location" },
  { id: "cost", label: "Cost" },
]

/** A device status in plain words, as the views name it. */
export function deviceStatusLabel(status: string): string {
  return (
    DEVICE_VIEWS.find((view) => view.value === status)?.label ??
    staffLabel(status)
  )
}

/** The register's status dot colour for each device status. */
export function deviceStatusTone(status: string): StatusTone {
  switch (status) {
    case "available":
      return "success"
    case "return_hold":
      return "warning"
    case "in_transit":
      return "primary"
    case "written_off":
      return "destructive"
    default:
      return "muted"
  }
}
