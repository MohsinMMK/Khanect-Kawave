import { formatPostedOn, formatQatarPostedOn } from "./posted-on"
import type { RenderDocument } from "./render-document"
import { isTransactionDate } from "./transaction-date"

type FrozenDateSnapshot = Pick<
  RenderDocument,
  | "snapshot_version"
  | "issued_at"
  | "transaction_date"
  | "transaction_date_source"
>
export type DocumentDateFacts = {
  transactionDate: string
  transactionDateNote: string
  recordedAt: string
}

/** Reads the sealed projection only. It never enriches or serializes the snapshot. */
export function documentDateFacts(document: {
  render_document?: FrozenDateSnapshot | null
  posted_at: string | null
}): DocumentDateFacts {
  const snapshot = document.render_document
  const date = snapshot?.transaction_date
  const source = snapshot?.transaction_date_source
  const hasDate = Boolean(
    snapshot &&
    snapshot.snapshot_version > 0 &&
    date &&
    isTransactionDate(date) &&
    (source === "explicit" || source === "server_today")
  )
  // Null in a sealed snapshot remains unknown; only snapshot-less records use actual posted_at.
  const recorded = snapshot ? snapshot.issued_at : document.posted_at
  const hasInstant =
    typeof recorded === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      recorded
    ) &&
    Number.isFinite(Date.parse(recorded))
  return {
    transactionDate: hasDate
      ? formatPostedOn(date)
      : "Original transaction date unavailable",
    transactionDateNote: hasDate
      ? source === "explicit"
        ? "Transaction date entered by staff."
        : "Qatar business date chosen when posted."
      : "This snapshot does not provide a verified business date.",
    recordedAt: hasInstant
      ? formatQatarPostedOn(recorded)
      : "Recorded time unavailable",
  }
}
