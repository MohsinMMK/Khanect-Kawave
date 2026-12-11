/**
 * The Quotes register's summary endpoints: the figures (`quote-kpis`) and
 * the tab counts (`stage-counts`). A server without them answers 404,
 * which reads as "not available" (null) so the register leaves that piece
 * out.
 */
import { apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"

import { unlessMissing } from "@/features/invoices/invoices-kpi-api"

export type QuoteKpis = {
  open: { count: number; total: string }
  approved: {
    count: number
    total: string
    series: { period_end: string; amount: string; count: number }[]
  }
  /** Approved over decided in the period as a share from 0 to 1 (assumed;
   * the contract does not say); null when none were decided. */
  approval_rate: number | null
  approval_rate_prev: number | null
  median_hours_to_approve: number | null
  period_from: string
  period_to: string
}

export type QuoteStageCounts = {
  all: number
  drafts: number
  sent: number
  approved: number
  declined: number
  expired: number
}

// Per shop, under "sales-work", so whatever refreshes quotes refreshes these.
export const quoteKpiKeys = {
  kpis: (days: number) =>
    businessQueryKey(["sales-work", "quote-kpis", days] as const),
  counts: (search: string) =>
    businessQueryKey(["sales-work", "stage-counts", "quote", search] as const),
}

export function fetchQuoteKpis(days: number, signal?: AbortSignal) {
  return unlessMissing(
    apiRequest<QuoteKpis>("GET", `/api/sales-work/quote-kpis?days=${days}`, {
      signal,
    }),
    (data) => Boolean(data.open && data.approved)
  )
}

export function fetchQuoteStageCounts(search: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ kind: "quote" })
  if (search) params.set("search", search)
  return unlessMissing(
    apiRequest<QuoteStageCounts>(
      "GET",
      `/api/sales-work/stage-counts?${params}`,
      { signal }
    ),
    (data) => typeof data.all === "number"
  )
}
