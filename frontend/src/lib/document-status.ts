/**
 * Labels and badge roles for sales document, payment and quotation states.
 * Color follows the semantic roles in DESIGN.md; every state keeps its own
 * visible label so color never carries the meaning alone.
 */
import type { SalesWorkStatus } from "@/lib/types"

export type StatusBadgeVariant =
  | "secondary"
  | "outline"
  | "success"
  | "warning"
  | "destructive"

export type StatusPresentation = {
  label: string
  variant: StatusBadgeVariant
}

export type DocumentState = "draft" | "posted" | "reversed"

/** Receivable state of a posted invoice as reported by the register API. */
export type PaymentState =
  | "paid"
  | "partially_paid"
  | "unpaid"
  | "overdue"
  | "not_applicable"

/**
 * Current quote revision state (`QuoteRevision.state`), plus the customer
 * decline planned in the redesign (backend phase B3).
 */
export type QuoteRevisionState =
  | "pending"
  | "accepted"
  | "superseded"
  | "cancelled"
  | "declined"

const DOCUMENT_STATES: Record<DocumentState, StatusPresentation> = {
  draft: { label: "Draft", variant: "outline" },
  posted: { label: "Saved", variant: "secondary" },
  reversed: { label: "Cancelled", variant: "destructive" },
}

const PAYMENT_STATES: Record<
  Exclude<PaymentState, "not_applicable">,
  StatusPresentation
> = {
  paid: { label: "Paid", variant: "success" },
  partially_paid: { label: "Partly paid", variant: "warning" },
  unpaid: { label: "Unpaid", variant: "secondary" },
  overdue: { label: "Overdue", variant: "warning" },
}

const UNAVAILABLE: StatusPresentation = {
  label: "Unavailable",
  variant: "outline",
}

/**
 * A cancel keeps the original `posted` and adds a posted reversal, so the
 * server's `reversed` flag (register row or full document) is what marks a
 * cancelled document; a `reversed` status is honoured too.
 */
export function isCancelledDocument(
  document:
    | { status?: string | null; reversed?: boolean | null }
    | null
    | undefined
): boolean {
  if (!document) return false
  return document.reversed === true || document.status === "reversed"
}

/**
 * Document types the server's Undo (`POST /documents/{id}/reverse`) can
 * cancel; it refuses every other type (returns, credit notes, card
 * payouts, warranty and trade-in records), so Undo is never offered on
 * them. Mirrors the allowlist in `backend/src/domain/reversal.rs`.
 */
export const REVERSIBLE_DOC_TYPES: ReadonlySet<string> = new Set([
  "sale",
  "supplier_purchase",
  "customer_purchase",
  "opening_balance",
  "accountant_journal",
  "cash_expense",
  "cash_movement",
  "customer_receipt",
  "supplier_payment",
  "customer_deposit",
  "supplier_advance",
  "customer_deposit_refund",
  "supplier_advance_refund",
])

/** Whether the server can cancel (Undo) a document of this type. */
export function isReversibleDocType(
  docType: string | null | undefined
): boolean {
  return Boolean(docType && REVERSIBLE_DOC_TYPES.has(docType))
}

export function documentStatusPresentation(
  state: DocumentState
): StatusPresentation {
  return DOCUMENT_STATES[state]
}

/**
 * Payment badge for a posted invoice. `not_applicable` (for example a
 * reversed sale) renders nothing; a missing or unknown state is shown as
 * Unavailable rather than guessed.
 */
export function paymentStatusPresentation(
  state: string | null | undefined
): StatusPresentation | null {
  if (state === "not_applicable") return null
  if (state && state in PAYMENT_STATES)
    return PAYMENT_STATES[state as keyof typeof PAYMENT_STATES]
  return UNAVAILABLE
}

/** Planned-sale lifecycle wording used in registers, e.g. "Partly invoiced". */
export function salesWorkStatusLabel(status: SalesWorkStatus): string {
  if (status === "partially_fulfilled") return "Partly invoiced"
  if (status === "fulfilled") return "Invoiced"
  if (status === "issued") return "Sent"
  return status.replace(/^./, (value) => value.toUpperCase())
}

/** Badge role for a planned-sale lifecycle state. */
function salesWorkStatusVariant(status: SalesWorkStatus): StatusBadgeVariant {
  if (status === "cancelled") return "destructive"
  if (status === "partially_fulfilled") return "warning"
  if (status === "accepted" || status === "fulfilled") return "success"
  return "secondary"
}

/**
 * Quote badge. A declined current revision on an issued quotation is shown
 * as Declined (warning: staff can revise); otherwise the lifecycle state.
 */
export function quoteStatusPresentation(
  status: SalesWorkStatus,
  revisionState?: QuoteRevisionState | null,
  /** A sent quote whose validity ended while waiting on the customer. */
  expired = false
): StatusPresentation {
  if (status === "issued" && revisionState === "declined")
    return { label: "Declined", variant: "warning" }
  if (status === "issued" && expired)
    return { label: "Expired", variant: "warning" }
  return {
    label: salesWorkStatusLabel(status),
    variant: salesWorkStatusVariant(status),
  }
}
