import { displayQuantity } from "@/lib/money"

import type { CartLineFacts } from "./cart-line-facts"
import { optionsSummary } from "./item-options"
import type { CartLine } from "./sell-cart"

/** The unit a line is counted in; whole pieces need none. */
export function cartLineUnit(line: CartLine): string | null {
  return line.kind === "accessory"
    ? (line.transaction_unit_symbol ??
        (line.stock_precision_class === "whole"
          ? null
          : (line.base_unit_symbol ?? null)))
    : null
}

/**
 * What a line says in the cart and on the checkout's bill: the quantity on
 * its picture (two or more whole pieces) and its muted facts.
 */
export function cartLineSummary(
  line: CartLine,
  facts: CartLineFacts | undefined
): { badge: string | null; details: string } {
  const unit = cartLineUnit(line)
  const stay = facts?.stay
  const badge =
    line.kind === "accessory" && !stay && !unit && Number(line.quantity) > 1
      ? displayQuantity(line.quantity)
      : null
  const options = line.kind === "accessory" ? optionsSummary(line.options) : ""
  const parts = [
    // A pack or a weight reads with its unit; whole pieces by the badge.
    ...(line.kind === "accessory" && !stay && unit
      ? [`${displayQuantity(line.quantity)} ${unit}`]
      : []),
    ...(facts?.details ?? []),
    ...(options ? [options] : []),
    ...(line.note ? [line.note] : []),
  ]
  if (parts.length === 0) {
    if (line.kind === "device") parts.push(line.identifier)
    else if (line.kind === "service") parts.push("Service")
  }
  if (line.price_overridden) parts.push("Price changed")
  return { badge, details: parts.join(" · ") }
}
