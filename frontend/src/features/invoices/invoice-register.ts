/**
 * Pure helpers for the Invoices register rows. Payment facts are live server
 * values (`DocumentSummary`); nothing here infers a balance or a due date.
 */
import { shopDay } from "@/lib/shop-time"
import type { DocumentSummary } from "@/lib/types"

/** Customer label for a register row; never invents a name. */
export function registerCustomerName(
  row: Pick<DocumentSummary, "party_id" | "party_name">
): string {
  if (row.party_name) return row.party_name
  return row.party_id ? "Customer unavailable" : "Walk-in customer"
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** The row's shop business day as `YYYY-MM-DD`, or null when unknown. */
export function registerBusinessDay(
  row: Pick<DocumentSummary, "transaction_date" | "posted_at">
): string | null {
  if (row.transaction_date && DATE_ONLY.test(row.transaction_date))
    return row.transaction_date
  return shopDay(row.posted_at)
}
