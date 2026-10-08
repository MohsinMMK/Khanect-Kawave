import type { PaperItemRow } from "@/features/sales-documents/paper-parts"
import { lineIdentityLines, lineQuantityLabel } from "@/lib/line-identity"
import { staffLabel } from "@/lib/staff-labels"
import {
  unrecordedLineIdentity,
  type DocumentView,
  type DocumentLineView,
} from "@/lib/types"

/** Canonical snapshot lines win; compatibility fallback only uses existing posted line snapshots. */
export function invoiceDisplayLines(
  document: DocumentView
): DocumentLineView[] {
  if (!document.render_document)
    return document.lines.filter((line) => line.line_kind !== "account")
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
    identity: { ...unrecordedLineIdentity, ...line.identity },
  }))
}

/** Paper item rows for a posted document's display lines. */
export function invoicePaperRows(document: DocumentView): PaperItemRow[] {
  return invoiceDisplayLines(document).map((line) => {
    const identity = lineIdentityLines(line)
    return {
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
