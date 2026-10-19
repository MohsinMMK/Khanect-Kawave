import {
  ArrowTurnBackwardIcon,
  DashboardSquare01Icon,
  DeliveryReturn01Icon,
  Package01Icon,
  PackageReceive01Icon,
  Settings02Icon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { staffLabel } from "@/lib/staff-labels"
import type { StockMovement } from "@/lib/types"
import { matchesSearch } from "./inventory-register"
import { movementLabel, movementLocation } from "./stock-movement-display"

/**
 * Stock history's views: every entry, or one kind of entry (the API's
 * `event_kind`). Transfer legs are stored as stock corrections, so they show
 * under Corrections.
 */
export type MovementView =
  | "all"
  | "sale"
  | "receipt"
  | "adjustment"
  | "return_in"
  | "return_out"
  | "opening"
export const MOVEMENT_VIEW_VALUES = [
  "sale",
  "receipt",
  "adjustment",
  "return_in",
  "return_out",
  "opening",
] as const satisfies readonly MovementView[]
export const MOVEMENT_VIEWS: readonly RegisterViewDefinition<MovementView>[] = [
  {
    value: "all",
    label: "All entries",
    description: "Every stock entry, latest first.",
    icon: DashboardSquare01Icon,
  },
  {
    value: "sale",
    label: "Sales",
    description: "Stock that left with a sale.",
    icon: ShoppingBag01Icon,
  },
  {
    value: "receipt",
    label: "Stock received",
    description: "Stock received from suppliers.",
    icon: PackageReceive01Icon,
  },
  {
    value: "adjustment",
    label: "Corrections",
    description: "Stock corrections and transfers between locations.",
    icon: Settings02Icon,
  },
  {
    value: "return_in",
    label: "Returns in",
    description: "Customer returns and cancellations that add stock back.",
    icon: ArrowTurnBackwardIcon,
  },
  {
    value: "return_out",
    label: "Returns out",
    description: "Supplier returns and cancellations that take stock out.",
    icon: DeliveryReturn01Icon,
  },
  {
    value: "opening",
    label: "Opening stock",
    description: "Stock entered when the shop started.",
    icon: Package01Icon,
  },
]
export const DEFAULT_MOVEMENT_TABS: readonly MovementView[] = [
  "all",
  "sale",
  "receipt",
  "adjustment",
]
export const MOVEMENT_TABS_STORAGE_KEY = "kawave.stock-movements.tabs"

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
