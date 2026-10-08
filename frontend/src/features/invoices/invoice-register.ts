/**
 * Pure helpers for the Invoices register rows. Payment facts are live server
 * values (`DocumentSummary`); nothing here infers a balance or a due date.
 */
import type { DocumentSummary } from "@/lib/types"

/** Customer label for a register row; never invents a name. */
export function registerCustomerName(
  row: Pick<DocumentSummary, "party_id" | "party_name">
): string {
  if (row.party_name) return row.party_name
  return row.party_id ? "Customer unavailable" : "Walk-in customer"
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** `YYYY-MM-DD` as a short date (`14 Oct 2026`) without timezone shifts. */
export function formatBusinessDate(value: string | null | undefined): string {
  const match = value ? DATE_ONLY.exec(value) : null
  if (!match) return "—"
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  )
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
}

/** The row's Qatar business day as `YYYY-MM-DD`, or null when unknown. */
export function registerBusinessDay(
  row: Pick<DocumentSummary, "transaction_date" | "posted_at">
): string | null {
  if (row.transaction_date && DATE_ONLY.test(row.transaction_date))
    return row.transaction_date
  if (!row.posted_at || !Number.isFinite(Date.parse(row.posted_at))) return null
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(row.posted_at))
}
