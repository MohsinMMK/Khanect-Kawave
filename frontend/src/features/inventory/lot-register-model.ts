import type { StatusTone } from "@/lib/status-tones"
import { locationLabel } from "@/lib/location-label"
import type { LotRegisterPlace, LotRegisterRow } from "@/lib/types"

/**
 * The Batches & expiry register's statuses in shop words, item and place
 * names. Its views, columns, filters and paged server query (`GET
 * /api/inventory/lots`) are in `lot-database.tsx`.
 */

type LotStatus = { tone: StatusTone; label: string }

/** A batch's status in shop words. */
export function lotStatus(status: string): LotStatus {
  switch (status) {
    case "open":
      return { tone: "success", label: "In stock" }
    case "expiring":
      return { tone: "warning", label: "Expiring soon" }
    case "expired":
      return { tone: "destructive", label: "Expired" }
    case "empty":
      return { tone: "muted", label: "None left" }
    default:
      return { tone: "muted", label: status }
  }
}

/** The item a batch belongs to: product, then its variant when it differs. */
export function lotItemName(
  row: Pick<LotRegisterRow, "product_name" | "variant_name" | "sku">
): string {
  const product = row.product_name.trim()
  const variant = row.variant_name.trim()
  if (product && variant && variant !== product)
    return `${product} · ${variant}`
  return product || variant || row.sku || "Item"
}

/** Where a batch is held, in shop words. */
export function lotPlaceName(place: LotRegisterPlace): string {
  if (place.in_transit) return "In transit"
  return locationLabel({
    id: place.location_id,
    name: place.location_name,
    code: place.location_code,
  })
}

/** The Location column: the one place, or how many hold the batch. */
export function lotPlacesSummary(places: readonly LotRegisterPlace[]): string {
  if (places.length === 0) return ""
  if (places.length === 1) return lotPlaceName(places[0]!)
  return `${places.length} locations`
}
