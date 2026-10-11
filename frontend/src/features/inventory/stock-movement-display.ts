import type { StockMovement } from "@/lib/types"

const EVENT_KINDS = [
  { value: "receipt", label: "Receipt" },
  { value: "sale", label: "Sale" },
  { value: "return_in", label: "Return / reversal in" },
  { value: "return_out", label: "Return / reversal out" },
  { value: "adjustment", label: "Adjustment" },
  { value: "opening", label: "Opening stock" },
]

export { EVENT_KINDS }

// Transfer legs are stored as adjustments; the location source tells them apart.
const TRANSFER_LABELS: Record<string, string> = {
  transfer_dispatch: "Transfer out",
  transfer_receipt: "Transfer in",
  transfer_return: "Transfer returned",
  transfer_loss: "Transfer lost",
}

export function movementLabel(row: StockMovement) {
  if (row.document_type === "reversal") {
    return row.event_kind === "return_in"
      ? "Stock in · reversal"
      : row.event_kind === "return_out"
        ? "Stock out · reversal"
        : `Reversal · ${row.event_kind}`
  }
  if (row.document_type === "sale_return") return "Customer return in"
  if (row.document_type === "purchase_return") return "Supplier return out"
  const transferLabel = TRANSFER_LABELS[row.location_provenance]
  if (transferLabel) return transferLabel
  return (
    EVENT_KINDS.find((item) => item.value === row.event_kind)?.label ??
    row.event_kind
  )
}

export function movementQuantity(row: StockMovement) {
  const stock = `${row.quantity}${row.base_unit_symbol ? ` ${row.base_unit_symbol}` : ""}`
  return row.transaction_quantity && row.pack_symbol
    ? `${row.transaction_quantity} ${row.pack_symbol} → ${stock}`
    : stock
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
