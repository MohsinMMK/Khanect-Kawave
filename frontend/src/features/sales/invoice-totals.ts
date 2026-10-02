import { subMoney, sumMoney } from "@/lib/money"
import type { DocumentView } from "@/lib/types"

export function invoiceTotals(document: DocumentView) {
  if (document.render_document) return document.render_document.amounts
  const subtotal = sumMoney(
    document.lines
      .filter((line) => line.line_kind !== "account")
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
  return { subtotal, discount, total: subMoney(subtotal, discount) }
}
