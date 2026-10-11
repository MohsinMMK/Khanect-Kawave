import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { locationLabel } from "@/lib/location-label"
import type { StockMovement } from "@/lib/types"

const EVENT_KINDS = [
  { value: "receipt", label: "Stock received" },
  { value: "sale", label: "Sale" },
  { value: "return_in", label: "Return or cancellation in" },
  { value: "return_out", label: "Return or cancellation out" },
  { value: "adjustment", label: "Stock correction" },
  { value: "opening", label: "Opening stock" },
]

export { EVENT_KINDS }

// A cancelled (reversed) record, named by what was cancelled.
const CANCELLATION_LABELS: Record<string, string> = {
  return_in: "Stock in · cancellation",
  return_out: "Stock out · cancellation",
  receipt: "Cancelled stock received",
  sale: "Cancelled sale",
  adjustment: "Cancelled stock correction",
  opening: "Cancelled opening stock",
}

// Transfer legs are stored as adjustments; the location source tells them apart.
const TRANSFER_LABELS: Record<string, string> = {
  transfer_dispatch: "Transfer out",
  transfer_receipt: "Transfer in",
  transfer_return: "Transfer returned",
  transfer_loss: "Transfer lost",
}

export function movementLabel(row: StockMovement) {
  if (row.document_type === "reversal") {
    return CANCELLATION_LABELS[row.event_kind] ?? "Cancellation"
  }
  if (row.document_type === "sale_return") return "Customer return in"
  if (row.document_type === "purchase_return") return "Supplier return out"
  if (row.event_kind === "receipt" && row.document_type === "supplier_purchase")
    return "Purchase"
  if (row.event_kind === "receipt" && row.document_type === "customer_purchase")
    return "Bought from customer"
  const transferLabel = TRANSFER_LABELS[row.location_provenance]
  if (transferLabel) return transferLabel
  return (
    EVENT_KINDS.find((item) => item.value === row.event_kind)?.label ??
    "Stock change"
  )
}

export function movementQuantity(row: StockMovement) {
  const stock = `${displayQuantity(row.quantity)}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity && row.pack_symbol
    ? `${displayQuantity(row.transaction_quantity)} ${row.pack_symbol} → ${stock}`
    : stock
}

/** The movement's location by name (seeded default reads Main shop). */
export function movementLocation(row: StockMovement) {
  return locationLabel({
    id: row.location_id,
    code: row.location_code,
    name: row.location_name,
  })
}

export function formatOccurredAt(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Qatar",
  }).format(new Date(value))
}

export function movementDirection(row: StockMovement) {
  return row.quantity.trim().startsWith("-") ? "out" : "in"
}
