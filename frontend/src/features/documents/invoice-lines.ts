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
