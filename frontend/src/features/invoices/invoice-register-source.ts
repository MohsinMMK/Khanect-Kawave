import type { QueryClient } from "@tanstack/react-query"

import { fetchDocumentPage, fetchSalesSummary } from "@/lib/api"
import { keys } from "@/lib/query-keys"

import { salesSummaryQueryKey } from "./invoice-followup-keys"
import { fetchDueSoonPage } from "./invoices-kpi-api"
import type { RegisterQuery } from "./invoice-register-query"
import type { InvoicePaymentFilter } from "./invoice-search"

/**
 * The server query of an invoice register view (search, filters, sort).
 * `dueSoon` is the Upcoming tab: open invoices due within 7 days.
 */
export type InvoiceQuery = Omit<RegisterQuery, "limit"> & { dueSoon?: true }

/** The cache key of one invoice query at one page size. */
export function invoicePagesKey(query: InvoiceQuery, limit: number) {
  return keys.documentPages(
    JSON.stringify({ register: "invoices", ...query, limit })
  )
}

/**
 * One offset page of invoices or returns. While nothing is searched, the
 * first page of a payment-filtered invoice query also reads the sales
 * summary, so the register and each Payment lane count all their records
 * (the summary counts every sale in the date range, so not while the
 * shop's own properties narrow the view).
 */
export async function fetchInvoicePage(
  queryClient: QueryClient,
  query: InvoiceQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  if (query.dueSoon) return fetchDueSoonPage(query, offset, limit, signal)
  const counted =
    offset === 0 &&
    query.scope === "sale" &&
    !query.settledSearch &&
    !query.cpFilters.length &&
    query.payment.length > 0
  const range = { date_from: query.dateFrom, date_to: query.dateTo }
  const [page, summary] = await Promise.all([
    fetchDocumentPage(
      {
        scope: query.scope,
        search: query.settledSearch || undefined,
        date_from: query.dateFrom,
        date_to: query.dateTo,
        payment_state: query.scope === "sale" ? query.payment : undefined,
        sort: query.sort,
        offset,
        limit,
        cp_filters: query.cpFilters,
        cp_sort: query.cpSort,
      },
      signal
    ),
    counted
      ? queryClient
          .fetchQuery({
            queryKey: salesSummaryQueryKey(range),
            queryFn: () => fetchSalesSummary(range),
          })
          .catch(() => undefined)
      : undefined,
  ])
  const count = summary
    ? query.payment.reduce(
        (sum, state: InvoicePaymentFilter) => sum + summary[state].count,
        0
      )
    : undefined
  return {
    ...page,
    total: count === undefined ? undefined : Math.max(count, page.rows.length),
  }
}
