import { subMoney, sumMoney } from "@/lib/money"
import { isItemLineKind } from "@/lib/render-document"
import type { DocumentView } from "@/lib/types"

/** A sale's amounts: the frozen snapshot, or the posted lines without one. */
export function invoiceTotals(document: DocumentView): {
  subtotal: string
  discount: string
  total: string
  service_charge?: string
  service_charge_percent?: string
  tip?: string
} {
  if (document.render_document) return document.render_document.amounts
  const subtotal = sumMoney(
    document.lines
      .filter((line) => isItemLineKind(line.line_kind))
      .map((line) => line.line_amount)
  )
  const discount = sumMoney(
    document.lines
      .filter((line) => line.line_kind === "account")
      .map((line) => line.line_amount)
  )
  // Returns store gross item lines but their discount adjustment only in the ledger.
  // Recorded refunds plus the original on-account credit give the posted net.
  if (document.doc_type === "sale_return") {
    const credit = (document.original_on_account ?? "0.00").replace(/^-/, "")
    const total = sumMoney([
      ...document.settlements.map((item) => item.amount),
      credit,
    ])
    return { subtotal, discount: subMoney(subtotal, total), total }
  }
  // Tips and service charge (0122) add to the total.
  const charges = document.lines.filter((line) => line.line_kind === "charge")
  const chargeOf = (memo: string) => {
    const matching = charges.filter((line) => line.memo === memo)
    return matching.length
      ? sumMoney(matching.map((line) => line.line_amount))
      : undefined
  }
  const serviceCharge = chargeOf("service_charge")
  const tip = chargeOf("tip")
  return {
    subtotal,
    discount,
    total: sumMoney([
      subMoney(subtotal, discount),
      ...charges.map((line) => line.line_amount),
    ]),
    ...(serviceCharge ? { service_charge: serviceCharge } : {}),
    ...(tip ? { tip } : {}),
  }
}
