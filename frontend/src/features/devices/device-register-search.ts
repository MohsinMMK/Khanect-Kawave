import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/** Every device status, in the order a board shows them. */
export const DEVICE_STATUSES = [
  "available",
  "return_hold",
  "in_transit",
  "sold",
  "returned_to_supplier",
  "written_off",
] as const

export type DeviceStatus = (typeof DEVICE_STATUSES)[number]

/** What the search box matches: a full IMEI (the default) or serial number. */
export type DeviceIdentifierKind = "imei" | "serial"

/**
 * `/devices` search params. Defaults stay out of the URL: `q` is the full
 * IMEI, or serial number with `by=serial`; `item` keeps the devices of one
 * catalog item; `device` opens that device in the side peek. Status views
 * are saved views in this browser, not URL state.
 */
export type DevicesSearch = {
  q?: string
  by?: "serial"
  item?: string
  device?: string
}

export function validateDevicesSearch(
  search: Record<string, unknown>
): DevicesSearch {
  return {
    q: optionalSearchText(search.q),
    by: optionalSearchChoice(search.by, ["serial"] as const),
    item: optionalSearchText(search.item),
    device: optionalSearchText(search.device),
  }
}
