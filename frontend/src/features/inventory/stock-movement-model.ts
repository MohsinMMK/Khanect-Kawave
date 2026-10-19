import { staffLabel } from "@/lib/staff-labels"
import type { StockMovement } from "@/lib/types"
import { matchesSearch } from "./inventory-register"
import { movementLabel, movementLocation } from "./stock-movement-display"

/** Every Stock history List column, in its default order. */
export type MovementColumn =
  | "item"
  | "date"
  | "type"
  | "code"
  | "location"
  | "quantity"
  | "value"
  | "source"
/** The columns a viewer may hide from Display. */
export type OptionalMovementColumn =
  | "date"
  | "code"
  | "location"
  | "value"
  | "source"

export const MOVEMENT_COLUMN_IDS: readonly MovementColumn[] = [
  "item",
  "date",
  "type",
  "code",
  "location",
  "quantity",
  "value",
  "source",
]

export const OPTIONAL_MOVEMENT_COLUMNS: readonly {
  id: OptionalMovementColumn
  label: string
}[] = [
  { id: "date", label: "Date" },
  { id: "code", label: "Item code" },
  { id: "location", label: "Location" },
  { id: "value", label: "Value" },
  { id: "source", label: "Source" },
]

/** The item as staff name it: product, then variant. */
export function movementItemName(row: StockMovement) {
  return `${row.product_name} · ${row.variant_name}`
}

/** Where the movement came from: its document number, else its kind. */
export function movementSource(row: StockMovement) {
  return (
    row.document_number ??
    (row.document_type ? staffLabel(row.document_type) : "No document")
  )
}

/**
 * Search over the loaded page: the stock history API has no text search,
 * so the box narrows the rows already fetched (item, item code, type,
 * location, source, reason, person and device).
 */
export function movementMatches(
  row: StockMovement,
  query: string,
  deviceLabel: (deviceId: string) => string
) {
  return matchesSearch(query, [
    row.product_name,
    row.variant_name,
    row.sku,
    movementLabel(row),
    movementLocation(row),
    movementSource(row),
    row.reason,
    row.actor_username,
    row.device_id ? deviceLabel(row.device_id) : null,
  ])
}
