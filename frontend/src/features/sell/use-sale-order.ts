import { useRef, useState } from "react"
import { useShopCapabilities } from "@/lib/settings-query"
import type { OrderType } from "@/lib/types"
import type { CartLine } from "./sell-cart"

const ORDER_TYPES_SHOWN: readonly OrderType[] = [
  "dine_in",
  "takeaway",
  "delivery",
]

/** Table service facts of the sale: its order type, table, guests, charges and
 * what the kitchen already has. */
export function useSaleOrder(
  capabilities: ReturnType<typeof useShopCapabilities>
) {
  // Table service: the order's type and table travel with the held cart, and
  // "Send to kitchen" prints what changed since the order was last saved.
  const tableService = capabilities.table_service
  // Untouched (null), a table service order is dine in; settings may load
  // after the till mounts, so the default is derived, not stored.
  const [orderTypeChoice, setOrderType] = useState<OrderType | "" | null>(null)
  const orderType: OrderType | "" =
    orderTypeChoice ?? (tableService ? "dine_in" : "")
  const [tableLabel, setTableLabel] = useState("")
  // Dine-in guests as typed (digits only); blank leaves it off the receipt.
  const [guests, setGuests] = useState("")
  // Tips and service charge (0122): staff may take the shop's service charge
  // off this sale, and a tip is typed at payment.
  const [serviceChargeRemoved, setServiceChargeRemoved] = useState(false)
  const [tip, setTip] = useState("")
  // The lines the order had when it was last saved (empty for a new order).
  const [kitchenSent, setKitchenSent] = useState<CartLine[]>([])
  // Lines whose note field holds a refused note, so Send can stop first.
  const invalidNotes = useRef(new Set<string>())
  // Delivery shows only when it is on, or when a resumed order already says so.
  const orderTypes = ORDER_TYPES_SHOWN.filter(
    (type) =>
      type !== "delivery" || capabilities.delivery || orderType === "delivery"
  )

  return {
    tableService,
    orderType,
    setOrderType,
    tableLabel,
    setTableLabel,
    guests,
    setGuests,
    serviceChargeRemoved,
    setServiceChargeRemoved,
    tip,
    setTip,
    kitchenSent,
    setKitchenSent,
    invalidNotes,
    orderTypes,
  }
}

export type SaleOrder = ReturnType<typeof useSaleOrder>
