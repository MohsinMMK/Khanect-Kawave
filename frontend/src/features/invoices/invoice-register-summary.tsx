/**
 * The Invoices register's summary (owner decision, 12 Dec 2026): status
 * tabs with counts, the four figures and the totals line over every
 * invoice the open view and tab find. Each comes from the server; while an
 * endpoint is missing (404) or failing, that piece stays out and the
 * register works as before. Nothing here is computed from loaded rows.
 */
import { useQuery } from "@tanstack/react-query"

import { DatabaseFigures } from "@/components/database/database-figures"
import type { DatabaseTotalsSourceProps } from "@/components/database/use-database-register-page"
import { MoneyText } from "@/components/money-text"
import { formatCount } from "@/lib/money"
import type { DocumentSummary } from "@/lib/types"

import type { InvoiceQuery } from "./invoice-register-source"
import {
  invoiceFigures,
  invoicesNote,
  SUMMARY_STALE_MS,
} from "./invoice-register-tabs"
import {
  fetchInvoicePageTotals,
  fetchSalesKpis,
  invoiceKpiKeys,
  invoiceQueryParams,
} from "./invoices-kpi-api"

const FIGURE_LABELS = [
  "Owed to you",
  "Overdue",
  "Collected this month",
  "Due in 30 days",
]

/** The strip over the invoices; left out while the server has no figures. */
export function InvoiceFigures() {
  const kpis = useQuery({
    queryKey: invoiceKpiKeys.kpis(),
    queryFn: ({ signal }) => fetchSalesKpis(signal),
    retry: false,
    staleTime: SUMMARY_STALE_MS,
  })
  if (kpis.isPending) {
    return (
      <DatabaseFigures
        label="Invoice figures"
        pending
        figures={FIGURE_LABELS.map((label) => ({
          id: label,
          label,
          value: "",
        }))}
      />
    )
  }
  if (!kpis.data) return null
  return (
    <DatabaseFigures
      label="Invoice figures"
      figures={invoiceFigures(kpis.data)}
    />
  )
}

/**
 * The totals line: how many invoices the view and tab find, how many show,
 * and their total and balance over every one of them.
 */
export function InvoiceTotals({
  query,
  rows,
  children,
}: DatabaseTotalsSourceProps<DocumentSummary, InvoiceQuery>) {
  const sale = query.scope === "sale"
  const filter = invoiceQueryParams(query).toString()
  const totals = useQuery({
    queryKey: invoiceKpiKeys.totals(filter),
    queryFn: ({ signal }) => fetchInvoicePageTotals(query, signal),
    enabled: sale,
    retry: false,
    staleTime: SUMMARY_STALE_MS,
  })
  const data = sale ? totals.data : null
  return children(
    data
      ? {
          label:
            data.count === rows.length
              ? invoicesNote(data.count)
              : `${invoicesNote(data.count)} · ${formatCount(rows.length)} shown`,
          values: {
            total: <MoneyText value={data.total} />,
            outstanding: <MoneyText value={data.balance} />,
          },
        }
      : null
  )
}
