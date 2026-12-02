import type { PaperItemRow } from "@/features/sales-documents/paper-parts"
import { plainPercent } from "@/features/sell/sale-lines"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { isItemLineKind } from "@/lib/render-document"
import { shopCurrency } from "@/lib/shop-location"
import { staffLabel } from "@/lib/staff-labels"
import {
  unrecordedLineIdentity,
  type DocumentView,
  type DocumentLineView,
} from "@/lib/types"

/** Canonical snapshot lines win; compatibility fallback only uses existing posted line snapshots. */
function invoiceDisplayLines(document: DocumentView): DocumentLineView[] {
  if (!document.render_document)
    return document.lines.filter((line) => isItemLineKind(line.line_kind))
  return document.render_document.lines.map((line) => ({
    line_no: line.line_no,
    line_kind: line.line_kind,
    variant_id: null,
    device_id: null,
    service_id: null,
    quantity: line.quantity,
    unit_price: line.unit_price,
    unit_cost: null,
    line_amount: line.net_amount ?? line.gross_amount,
    memo: "",
    // Options (0119) are frozen beside the identity, not inside it.
    identity: {
      ...unrecordedLineIdentity,
      ...line.identity,
      ...(line.options?.length ? { options: line.options } : {}),
    },
  }))
}

/**
 * "Line discount −QAR 10.00 (10%)" for a frozen staff line discount (0081),
 * as the PDF prints it under the unit price; undefined otherwise.
 */
function frozenLineDiscountNote(
  document: DocumentView,
  lineNo: number
): string | undefined {
  const line = document.render_document?.lines.find(
    (item) => item.line_no === lineNo
  )
  if (!line?.line_discount_amount) return undefined
  const percent = line.line_discount_percent
    ? ` (${plainPercent(line.line_discount_percent)}%)`
    : ""
  return `Line discount −${shopCurrency()} ${line.line_discount_amount}${percent}`
}

/** Paper item rows for a posted document's display lines. */
export function invoicePaperRows(document: DocumentView): PaperItemRow[] {
  return invoiceDisplayLines(document).map((line) => {
    const identity = lineIdentityLines(line)
    const discountNote = frozenLineDiscountNote(document, line.line_no)
    return {
      ...(discountNote ? { discountNote } : {}),
      key: line.line_no,
      title: identity[0] || staffLabel(line.line_kind),
      identity: identity.slice(1),
      quantityLabel: lineQuantityLabel(line).replace(/\.0+(?=\s|$)/, ""),
      unitPrice: line.unit_price,
      amount: line.line_amount,
      screenNote: line.pricing
        ? `Price source: ${line.pricing.source_label}${line.pricing.overridden ? " · override" : ""}`
        : undefined,
    }
  })
}
