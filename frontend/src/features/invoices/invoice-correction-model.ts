import { formatDateOnly, parseDateOnly } from "@/lib/date-only"
import { moneyEqual } from "@/lib/money"
import type { AuthUser, DocumentView } from "@/lib/types"

/** Matches the server's `MAX_CORRECTION_REASON_CHARS`. */
export const CORRECTION_REASON_MAX_LENGTH = 500

export type CorrectionField =
  | "customer"
  | "date"
  | "due"
  | "reference"
  | "notes"

/** The invoice as the owner wants it: every editable fact, not a patch. */
export type CorrectionDraft = {
  party_id: string | null
  /** The recorded invoice date; the server bounds a move (`date-window`). */
  invoice_date: string | null
  due_on: string | null
  customer_reference: string
  customer_notes: string
}

/** What the owner may change on this posted invoice from the side panel. */
export type CorrectionAccess = {
  /** Any field; false hides every edit affordance. */
  any: boolean
  customer: boolean
  /**
   * Why the customer is shown but cannot change while other fields can;
   * null when the customer is editable or nothing is.
   */
  customerLocked: string | null
  /** Offers the date; the server's window may still refuse the move. */
  date: boolean
  due: boolean
}

const NO_ACCESS: CorrectionAccess = {
  any: false,
  customer: false,
  customerLocked: null,
  date: false,
  due: false,
}

/** Mirrors the server refusal for a sale paid when it was made. */
export const PAID_CUSTOMER_LOCKED =
  "Paid when sold, so the customer cannot change."

/**
 * Only the owner edits a posted invoice, and only while nothing is paid
 * against it (`docs/policies.md`, owner invoice corrections). The server
 * still refuses an invoice something is built on (a return, a credit note,
 * an accepted quote); the panel shows that refusal in plain words.
 *
 * A sale paid at the till (cash, card or transfer, fully or partly) keeps its
 * customer: the server refuses the move so the payment is not credited to
 * someone else. Its recorded settlements are on the loaded document.
 */
export function correctionAccess({
  user,
  document,
  outstanding,
  reversed,
}: {
  user: Pick<AuthUser, "role"> | null | undefined
  document: DocumentView | undefined
  outstanding: string | null
  reversed: boolean
}): CorrectionAccess {
  const render = document?.render_document
  if (
    user?.role !== "owner" ||
    !document ||
    !render ||
    document.doc_type !== "sale" ||
    document.status !== "posted" ||
    reversed
  )
    return NO_ACCESS
  const onAccount = !moneyEqual(document.original_on_account, "0.00")
  const untouched =
    !onAccount ||
    (outstanding !== null &&
      moneyEqual(outstanding, document.original_on_account))
  if (!untouched) return NO_ACCESS
  const hasCustomer = Boolean(render.party_id)
  const paidWhenSold = document.settlements.length > 0
  return {
    any: true,
    customer: hasCustomer && !paidWhenSold,
    customerLocked: hasCustomer && paidWhenSold ? PAID_CUSTOMER_LOCKED : null,
    date: Boolean(render.transaction_date),
    due: onAccount && Boolean(render.terms.due_on),
  }
}

export function draftFromDocument(document: DocumentView): CorrectionDraft {
  const render = document.render_document
  return {
    party_id: render?.party_id ?? null,
    invoice_date: render?.transaction_date ?? null,
    due_on: render?.terms.due_on ?? null,
    customer_reference: render?.presentation?.customer_reference ?? "",
    customer_notes: render?.presentation?.customer_notes ?? "",
  }
}

function sameDraft(left: CorrectionDraft, right: CorrectionDraft) {
  return (
    left.party_id === right.party_id &&
    left.invoice_date === right.invoice_date &&
    left.due_on === right.due_on &&
    left.customer_reference.trim() === right.customer_reference.trim() &&
    left.customer_notes.trim() === right.customer_notes.trim()
  )
}

/** True when the draft differs from the invoice as it reads now. */
export function draftChanged(document: DocumentView, draft: CorrectionDraft) {
  return !sameDraft(draftFromDocument(document), draft)
}

/**
 * Moves the invoice date and keeps the payment terms: the due date shifts
 * by the same number of days unless the owner already set it by hand.
 */
export function moveInvoiceDate(
  draft: CorrectionDraft,
  invoiceDate: string,
  dueEdited: boolean
): Partial<CorrectionDraft> {
  const before = draft.invoice_date ? parseDateOnly(draft.invoice_date) : null
  const after = parseDateOnly(invoiceDate)
  const due = draft.due_on ? parseDateOnly(draft.due_on) : null
  if (dueEdited || !before || !after || !due)
    return { invoice_date: invoiceDate }
  const days = Math.round((after.getTime() - before.getTime()) / 86_400_000)
  due.setDate(due.getDate() + days)
  return { invoice_date: invoiceDate, due_on: formatDateOnly(due) }
}
