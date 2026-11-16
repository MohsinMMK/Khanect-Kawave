import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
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
 * are saved views in this browser, not URL state: an older link's
 * `status` opens that status's view once (`DEVICE_LEGACY_LINKS`).
 */
export type DevicesSearch = {
  q?: string
  by?: "serial"
  item?: string
  device?: string
  /** Older link: a status tab; opens its view once, then dropped. */
  status?: DeviceStatus
}

export function validateDevicesSearch(
  search: Record<string, unknown>
): DevicesSearch {
  return {
    q: optionalSearchText(search.q),
    by: optionalSearchChoice(search.by, ["serial"] as const),
    item: optionalSearchText(search.item),
    device: optionalSearchText(search.device),
    status: optionalSearchChoice(search.status, DEVICE_STATUSES),
  }
}

/**
 * An older `status=` link: the saved view filtered to that status alone
 * opens (Available, Sold); a status without one is set on the open view.
 */
export const DEVICE_LEGACY_LINKS: readonly DatabaseLegacyLink<DevicesSearch>[] =
  [
    {
      when: (search) => search.status !== undefined,
      view: (view, search) =>
        view.filters.status?.length === 1 &&
        view.filters.status[0] === search.status,
      filters: (search): Record<string, string[]> =>
        search.status ? { status: [search.status] } : {},
      drop: { status: undefined },
    },
  ]
