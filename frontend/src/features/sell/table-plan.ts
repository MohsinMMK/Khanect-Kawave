import type { DiningTable, PosHeldCartSummary } from "@/lib/types"

import { tableTitle } from "./kitchen-note"
import { ORDER_TYPE_LABELS } from "./kitchen-ticket"

/** A table's name as orders and the plan are matched: case never matters. */
export function tableKey(label: string | null | undefined) {
  return label?.trim().toLowerCase() ?? ""
}

/** The plan's tables by area, in plan order; tables without an area last. */
export function tablesByArea(plan: readonly DiningTable[]) {
  const areas = new Map<string, DiningTable[]>()
  for (const table of plan) {
    const area = table.area ?? ""
    areas.set(area, [...(areas.get(area) ?? []), table])
  }
  return [...areas.entries()].sort(([a], [b]) =>
    a === "" ? 1 : b === "" ? -1 : 0
  )
}

export const heldCartName = (cart: PosHeldCartSummary) =>
  cart.party_name ?? "Walk-in customer"

/** An open order is known by its number and table, then its customer. */
export const heldOrderName = (cart: PosHeldCartSummary) =>
  [
    cart.order_number ? `#${cart.order_number}` : "",
    cart.table_label
      ? tableTitle(cart.table_label)
      : (cart.party_name ??
        (cart.order_type && cart.order_type !== "dine_in"
          ? ORDER_TYPE_LABELS[cart.order_type]
          : heldCartName(cart))),
  ]
    .filter(Boolean)
    .join(" · ")
