import type { DocumentBalances } from "@/lib/document-balances"
import type { PaymentState } from "@/lib/document-status"
import { moneyAtLeast, moneyEqual, sumMoney } from "@/lib/money"
import { QATAR_ZONE } from "@/lib/qatar"
import type { RenderDocument } from "@/lib/render-document"
import type { DocumentView } from "@/lib/types"

/** True when the invoice was posted with an on-account amount for a customer. */
export function postedOnAccount(
  document: Pick<DocumentView, "party_id" | "original_on_account">
): boolean {
  if (!document.party_id) return false
  try {
    return !moneyEqual(document.original_on_account || "0.00", "0.00")
  } catch {
    return false
  }
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** "2026-10-14" → "14 Oct 2026" without any timezone shift; null when malformed. */
export function formatDueDate(value: string | null | undefined): string | null {
  const match = value ? DATE_ONLY.exec(value) : null
  if (!match) return null
  const month = SHORT_MONTHS[Number(match[2]) - 1]
  const day = Number(match[3])
  if (!month || day < 1 || day > 31) return null
  return `${day} ${month} ${match[1]}`
}

/** Today's calendar date in Asia/Qatar as YYYY-MM-DD. */
export function qatarToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: QATAR_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

/**
 * Recorded due date and payment terms, e.g. "Due 14 Oct 2026 · 14-day terms".
 * Only frozen snapshot facts are used; nothing is inferred from the posting
 * date or today's customer profile.
 */
export function invoiceDueText(
  terms: RenderDocument["terms"] | null | undefined
): string {
  const due = formatDueDate(terms?.due_on)
  const days = terms?.payment_terms_days
  const termsText =
    typeof days === "number" && Number.isInteger(days) && days >= 0
      ? `${days}-day terms`
      : null
  if (due && termsText) return `Due ${due} · ${termsText}`
  if (due) return `Due ${due}`
  if (termsText) return `${termsText} · No due date recorded`
  return "No due date recorded"
}

/** Receivable facts for this invoice from the live balances endpoint. */
export type InvoiceReceivable = {
  original: string
  outstanding: string
}

/**
 * Sums the live receivable entries for the invoice. Returns null when there is
 * no receivable entry; callers decide what an absent receivable means.
 */
export function invoiceReceivable(
  balances: Pick<DocumentBalances, "balances">
): InvoiceReceivable | null {
  const receivables = balances.balances.filter(
    (balance) => balance.entry_kind === "receivable"
  )
  if (!receivables.length) return null
  return {
    original: sumMoney(receivables.map((balance) => balance.original_amount)),
    outstanding: sumMoney(receivables.map((balance) => balance.open_amount)),
  }
}

function isNegative(value: string) {
  return value.trim().startsWith("-")
}

/**
 * Conservative current payment state for a posted invoice. Returns null when
 * the facts are not clearly available, so the page shows no payment badge
 * rather than a guess. "Paid" means the receivable is settled (or none was
 * recorded because the invoice was fully tendered), not proof of cash.
 */
export function deriveInvoicePaymentState({
  reversed,
  total,
  originalOnAccount,
  balances,
  dueOn,
  today,
}: {
  reversed: boolean
  /** Discount-aware invoice total at posting. */
  total: string
  originalOnAccount: string
  balances: Pick<DocumentBalances, "balances"> | null | undefined
  dueOn: string | null | undefined
  today: string
}): PaymentState | null {
  if (reversed) return "not_applicable"
  if (!balances) return null
  const receivable = invoiceReceivable(balances)
  if (!receivable) {
    // No receivable entry: only a fully tendered invoice is clearly settled.
    return moneyEqual(originalOnAccount, "0.00") ? "paid" : null
  }
  if (isNegative(receivable.outstanding) || isNegative(receivable.original))
    return null
  if (moneyEqual(receivable.outstanding, "0.00")) return "paid"
  if (dueOn && DATE_ONLY.test(dueOn) && dueOn < today) return "overdue"
  // Anything recorded against the total (tender at posting, receipts,
  // credits or returns) makes the invoice partly paid.
  return moneyAtLeast(receivable.outstanding, total)
    ? "unpaid"
    : "partially_paid"
}
