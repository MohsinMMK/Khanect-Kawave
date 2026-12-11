import type { OrderType } from "@/lib/types"

import { tableTitle } from "./kitchen-note"
import { parseSaleGuests } from "./sale-lines"

/**
 * What the cart is called (owner direction, 11 Dec 2026): a table-service
 * order by its table, takeaway or delivery app; any other shop by its
 * customer.
 */
export function cartHeaderTitle({
  tableService,
  orderType,
  tableLabel,
  channelName,
  customerName,
}: {
  tableService: boolean
  orderType: OrderType | ""
  tableLabel: string
  /** The delivery app's name, when one is chosen. */
  channelName?: string
  customerName?: string
}) {
  if (!tableService) return customerName || "Walk-in customer"
  if (orderType === "takeaway") return "Takeaway"
  if (orderType === "delivery") return channelName || "Delivery"
  if (orderType === "dine_in") return tableTitle(tableLabel) || "Dine in"
  return tableTitle(tableLabel) || "Order"
}

/** The 12px line under the title; empty when there is nothing to add. */
export function cartHeaderSubtitle({
  tableService,
  orderType,
  tableLabel,
  channelName,
  guests,
  orderNumber,
  itemCount,
  customerName,
  titleIsCustomer,
}: {
  tableService: boolean
  orderType: OrderType | ""
  tableLabel: string
  channelName?: string
  /** Dine-in guests as typed. */
  guests: string
  orderNumber: number | null
  itemCount: number
  customerName?: string
  titleIsCustomer: boolean
}) {
  const parts: string[] = []
  if (!tableService) {
    // An empty cart says so below; the line stays out of its way.
    if (itemCount > 0)
      parts.push(`${itemCount} ${itemCount === 1 ? "item" : "items"}`)
  } else {
    if (orderType === "dine_in") {
      // An order without a table is already titled Dine in.
      if (tableLabel.trim()) parts.push("Dine in")
      const count = parseSaleGuests(guests)
      if (count) parts.push(`${count} ${count === 1 ? "guest" : "guests"}`)
    } else if (orderType === "delivery" && channelName) {
      parts.push("Delivery")
    }
    if (orderNumber !== null) parts.push(`Order ${orderNumber}`)
  }
  if (customerName && !titleIsCustomer) parts.push(customerName)
  return parts.join(" · ")
}
