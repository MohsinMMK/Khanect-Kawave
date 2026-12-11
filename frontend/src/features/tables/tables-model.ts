import { tableKey, tablesByArea } from "@/features/sell/table-plan"
import type { StatusTone } from "@/lib/status-tones"
import type {
  DiningTable,
  HeldKitchenStatus,
  PosHeldCartSummary,
} from "@/lib/types"

export const TABLE_VIEWS = ["floor", "board", "list"] as const
export type TableView = (typeof TABLE_VIEWS)[number]

export type OrderStage = "unsent" | HeldKitchenStatus

/** Where an order stands, in the order it happens. */
export const ORDER_STAGES: readonly {
  id: OrderStage
  label: string
  tone: StatusTone
  empty: string
}[] = [
  {
    id: "unsent",
    label: "Not sent",
    tone: "muted",
    empty: "Every order is with the kitchen.",
  },
  {
    id: "sent",
    label: "In the kitchen",
    tone: "warning",
    empty: "Nothing is being made.",
  },
  {
    id: "ready",
    label: "Ready",
    tone: "success",
    empty: "Nothing waiting to go out.",
  },
  {
    id: "served",
    label: "Served",
    tone: "muted",
    empty: "No one is waiting to pay.",
  },
]

export function orderStage(order: PosHeldCartSummary): OrderStage {
  return order.kitchen_status ?? "unsent"
}

/** The floor: the plan's tables with their orders, and the orders elsewhere. */
export function floorPlan(
  plan: readonly DiningTable[],
  orders: readonly PosHeldCartSummary[]
) {
  const known = new Set(plan.map((table) => tableKey(table.label)))
  return {
    areas: tablesByArea(plan).map(([area, tables]) => ({
      area,
      tables: tables.map((table) => ({
        table,
        orders: orders.filter(
          (order) => tableKey(order.table_label) === tableKey(table.label)
        ),
      })),
    })),
    elsewhere: orders.filter(
      (order) => !known.has(tableKey(order.table_label))
    ),
  }
}

/** Only a whole number above one splits; a money discount keeps a line whole. */
export function splits(line: {
  kind: string
  quantity?: string | null
  discount_amount?: string | null
}) {
  const quantity = Number(line.quantity)
  return (
    line.kind === "accessory" &&
    Number.isInteger(quantity) &&
    quantity > 1 &&
    !Number(line.discount_amount ?? 0)
  )
}
