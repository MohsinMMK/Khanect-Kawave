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
 * date or today's customer profile. Terms a staff member changed for this
 * invoice (provenance `invoice_override`, 0081) say so.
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
  const changed =
    terms?.provenance === "invoice_override"
      ? " (changed for this invoice)"
      : ""
  if (due && termsText) return `Due ${due} · ${termsText}${changed}`
  if (due) return `Due ${due}${changed}`
  if (termsText) return `${termsText}${changed} · No due date recorded`
  return "No due date recorded"
}

/** Largest payment-terms override, in days (server rule, 0081). */
export const MAX_PAYMENT_TERMS_DAYS = 3650

function utcDate(value: string): Date | null {
  const match = DATE_ONLY.exec(value)
  if (!match) return null
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  )
  return date.toISOString().slice(0, 10) === value ? date : null
}

/** Calendar date `days` after a YYYY-MM-DD business date; null when malformed. */
export function addCalendarDays(date: string, days: number): string | null {
  const start = utcDate(date)
  if (!start || !Number.isInteger(days)) return null
  return new Date(start.getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10)
}

/** Whole calendar days from one YYYY-MM-DD date to another; null when malformed. */
export function calendarDaysBetween(from: string, to: string): number | null {
  const start = utcDate(from)
  const end = utcDate(to)
  if (!start || !end) return null
  return Math.round((end.getTime() - start.getTime()) / 86_400_000)
}

/** True for a real YYYY-MM-DD calendar date. */
export function isCalendarDate(value: string): boolean {
  return utcDate(value) !== null
}

/** How the invoice's payment terms are chosen in the editor. */
export type InvoiceTermsMode = "customer" | "days" | "date"

export type InvoiceTermsChoice = {
  mode: InvoiceTermsMode
  /** Days as typed, used in "days" mode. */
  days: string
  /** YYYY-MM-DD due date, used in "date" mode. */
  dueOn: string
}

/** Whole days 0–3650 typed by staff, or null. */
export function parseTermsDays(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d{1,4}$/.test(trimmed)) return null
  const days = Number(trimmed)
  return days <= MAX_PAYMENT_TERMS_DAYS ? days : null
}

/**
 * Why the chosen terms cannot be posted for an invoice dated `invoiceDate`,
 * or null. Mirrors the server: days 0–3650; a due date from the invoice date
 * up to 3650 days later. Customer terms never fail here.
 */
export function invoiceTermsError(
  choice: InvoiceTermsChoice,
  invoiceDate: string | null
): string | null {
  if (choice.mode === "customer") return null
  if (choice.mode === "days")
    return parseTermsDays(choice.days) === null
      ? "Enter whole days from 0 to 3650."
      : null
  if (!choice.dueOn) return "Choose the due date."
  if (!isCalendarDate(choice.dueOn)) return "Choose a valid due date."
  if (!invoiceDate) return null
  const days = calendarDaysBetween(invoiceDate, choice.dueOn)
  if (days === null) return null
  if (days < 0)
    return `The due date cannot be before the invoice date (${formatDueDate(invoiceDate)}).`
  if (days > MAX_PAYMENT_TERMS_DAYS)
    return "The due date must be within 3650 days of the invoice date."
  return null
}

/** Effective terms the invoice is expected to carry, before posting. */
export type PlannedInvoiceTerms = {
  /** Expected due date, or null while the invoice date is unknown. */
  dueOn: string | null
  /** Terms in days, or null while unknown. */
  days: number | null
  /** True when staff changed the customer's terms for this invoice. */
  changed: boolean
}

/**
 * Expected due date and terms for an invoice dated `invoiceDate` (the Qatar
 * business date), from the customer's effective terms or the staff choice.
 * The server recomputes and freezes them when the invoice is posted.
 */
export function plannedInvoiceTerms(
  customerTermsDays: number,
  choice: InvoiceTermsChoice,
  invoiceDate: string | null
): PlannedInvoiceTerms {
  if (choice.mode === "date") {
    const due = isCalendarDate(choice.dueOn) ? choice.dueOn : null
    return {
      dueOn: due,
      days: due && invoiceDate ? calendarDaysBetween(invoiceDate, due) : null,
      changed: true,
    }
  }
  const days =
    choice.mode === "days" ? parseTermsDays(choice.days) : customerTermsDays
  return {
    dueOn:
      days !== null && invoiceDate ? addCalendarDays(invoiceDate, days) : null,
    days,
    changed: choice.mode === "days",
  }
}

/**
 * "Due 14 Nov 2026 · 30-day terms (customer terms)" or "… (changed for this
 * invoice)"; without a known date only the terms are named.
 */
export function plannedTermsText(terms: PlannedInvoiceTerms): string {
  const source = terms.changed ? "changed for this invoice" : "customer terms"
  const due = formatDueDate(terms.dueOn)
  const days =
    terms.days !== null && terms.days >= 0 ? `${terms.days}-day terms` : null
  if (due && days) return `Due ${due} · ${days} (${source})`
  if (due) return `Due ${due} (${source})`
  if (days) return `${days} (${source})`
  return `Terms not set (${source})`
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
