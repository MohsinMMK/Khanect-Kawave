/**
 * The Invoices register's figures, status counts, totals and new-invoice
 * sources (docs/api.md, Documents). These endpoints are newer than the
 * register: a server without one answers 404, and the register then leaves
 * that piece out (`null`) rather than showing an error or a made-up number.
 */
import { appendCustomPropertyQuery } from "@/lib/custom-properties"
import { ApiRequestError, apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"
import type { DocumentPage, RegisterSort } from "@/lib/types"

import type { InvoiceQuery } from "./invoice-register-source"

/** One weekly point of a figure's sparkline, oldest first. */
export type KpiPoint = { period_end: string; amount: string; count: number }

export type CountedAmount = {
  count: number
  amount: string
  series: readonly KpiPoint[]
}

/** `GET /api/documents/sales-kpis`. */
export type SalesKpis = {
  business_date: string
  currency: string
  owed: CountedAmount
  overdue: CountedAmount
  due_next_30: CountedAmount
  /** Money actually received this shop month, by shop date. */
  collected_month: {
    amount: string
    prev_amount: string
    /** Change on the month before as a percent with one decimal
     * ("21.0", "-4.5"); null when the month before had nothing. */
    change_pct: string | null
    series: readonly KpiPoint[]
  }
}

/** `GET /api/documents/register-counts`: every invoice in each tab. */
export type InvoiceRegisterCounts = {
  all: number
  drafts: number
  sent: number
  overdue: number
  paid: number
  upcoming: number
}

/** `GET /api/documents/page/totals`: over every row the query finds. */
export type InvoicePageTotals = {
  count: number
  total: string
  balance: string
}

/** `GET /api/parties/{id}/invoice-sources`. */
export type InvoiceSources = {
  approved_quotes: readonly {
    work_item_id: string
    number: string
    revision_number: number | null
    total: string
    approved_at: string | null
  }[]
  unpaid_counter_sales: { count: number; total: string }
}

/**
 * An endpoint the server does not have yet reads as "not available", as
 * does an answer without the expected shape (`valid`).
 */
export async function unlessMissing<T>(
  request: Promise<T>,
  valid: (data: T) => boolean = () => true
): Promise<T | null> {
  try {
    const data = await request
    return data && valid(data) ? data : null
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null
    throw error
  }
}

export const invoiceKpiKeys = {
  // Under "documents", so whatever refreshes invoices after a posting
  // refreshes these too.
  kpis: () => businessQueryKey(["documents", "sales-kpis"] as const),
  counts: (filter: string) =>
    businessQueryKey(["documents", "register-counts", filter] as const),
  totals: (filter: string) =>
    businessQueryKey(["documents", "page-totals", filter] as const),
  sources: (partyId: string) =>
    businessQueryKey(["documents", "invoice-sources", partyId] as const),
}

export function fetchSalesKpis(signal?: AbortSignal) {
  return unlessMissing(
    apiRequest<SalesKpis>("GET", "/api/documents/sales-kpis", { signal }),
    (data) =>
      Boolean(
        data.owed && data.overdue && data.due_next_30 && data.collected_month
      )
  )
}

/** The tab counts for the register's search (every tab, every date). */
export function fetchInvoiceRegisterCounts(
  search: string,
  signal?: AbortSignal
) {
  const params = new URLSearchParams()
  if (search) params.set("search", search)
  const query = params.toString()
  return unlessMissing(
    apiRequest<InvoiceRegisterCounts>(
      "GET",
      `/api/documents/register-counts${query ? `?${query}` : ""}`,
      { signal }
    ),
    (data) => typeof data.all === "number"
  )
}

/** The register query as `/api/documents/page` parameters. */
export function invoiceQueryParams(
  query: InvoiceQuery,
  payment: readonly string[] = query.dueSoon ? ["due_soon"] : query.payment
): URLSearchParams {
  const params = new URLSearchParams()
  const own: Record<string, string | undefined> = {
    scope: query.scope,
    search: query.settledSearch || undefined,
    date_from: query.dateFrom,
    date_to: query.dateTo,
    payment_state:
      query.scope === "sale" && payment.length ? payment.join(",") : undefined,
    sort: query.sort as RegisterSort | undefined,
  }
  for (const [key, value] of Object.entries(own)) {
    if (value) params.set(key, value)
  }
  return appendCustomPropertyQuery(params, query.cpFilters, query.cpSort)
}

/** One page of the Upcoming tab (`payment_state=due_soon`). */
export function fetchDueSoonPage(
  query: InvoiceQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  const params = invoiceQueryParams(query, ["due_soon"])
  params.set("offset", String(offset))
  params.set("limit", String(limit))
  return apiRequest<DocumentPage>("GET", `/api/documents/page?${params}`, {
    signal,
  })
}

/** Totals over every row of a register query and tab. */
export function fetchInvoicePageTotals(
  query: InvoiceQuery,
  signal?: AbortSignal
) {
  return unlessMissing(
    apiRequest<InvoicePageTotals>(
      "GET",
      `/api/documents/page/totals?${invoiceQueryParams(query)}`,
      { signal }
    ),
    (data) => typeof data.count === "number" && typeof data.total === "string"
  )
}

export function fetchInvoiceSources(partyId: string, signal?: AbortSignal) {
  return unlessMissing(
    apiRequest<InvoiceSources>(
      "GET",
      `/api/parties/${encodeURIComponent(partyId)}/invoice-sources`,
      { signal }
    ),
    (data) => Array.isArray(data.approved_quotes)
  )
}
