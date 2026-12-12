/**
 * The Quotes register's figures strip and totals line. Each comes from the
 * server; while an endpoint is missing (404) or failing, it stays out.
 */
import { useQuery } from "@tanstack/react-query"

import { DatabaseFigures } from "@/components/database/database-figures"
import type { DatabaseTotalsSourceProps } from "@/components/database/use-database-register-page"
import { MoneyText } from "@/components/money-text"
import { fetchSalesWorkSummary } from "@/lib/api"
import { formatCount } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { SalesWorkSummary } from "@/lib/types"

import type { QuoteQuery } from "./quote-register-source"
import {
  QUOTE_KPI_DAYS,
  QUOTE_SUMMARY_STALE_MS,
  quoteFigures,
  quoteQueryTotals,
  quotesNote,
} from "./quote-register-tabs"
import { fetchQuoteKpis, quoteKpiKeys } from "./quotes-kpi-api"

const FIGURE_LABELS = [
  "Open quotes",
  `Approved, ${QUOTE_KPI_DAYS} days`,
  "Approval rate",
  "Time to approve",
]

export function QuoteFigures() {
  const kpis = useQuery({
    queryKey: quoteKpiKeys.kpis(QUOTE_KPI_DAYS),
    queryFn: ({ signal }) => fetchQuoteKpis(QUOTE_KPI_DAYS, signal),
    retry: false,
    staleTime: QUOTE_SUMMARY_STALE_MS,
  })
  if (kpis.isPending) {
    return (
      <DatabaseFigures
        label="Quote figures"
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
    <DatabaseFigures label="Quote figures" figures={quoteFigures(kpis.data)} />
  )
}

/**
 * The totals line over every quote the view and tab find, from the same
 * stage summary the register counts with.
 */
export function QuoteTotals({
  query,
  rows,
  children,
}: DatabaseTotalsSourceProps<SalesWorkSummary, QuoteQuery>) {
  const { settledSearch, kind } = query
  const summary = useQuery({
    queryKey: keys.salesWorkSummary(JSON.stringify({ settledSearch, kind })),
    queryFn: ({ signal }) =>
      fetchSalesWorkSummary(
        { search: settledSearch || undefined, kind },
        signal
      ),
    retry: false,
    staleTime: QUOTE_SUMMARY_STALE_MS,
  })
  const totals = summary.data ? quoteQueryTotals(summary.data, query) : null
  return children(
    totals
      ? {
          label:
            totals.count === rows.length
              ? quotesNote(totals.count)
              : `${quotesNote(totals.count)} · ${formatCount(rows.length)} shown`,
          values: {
            total: <MoneyText value={totals.total.toFixed(2)} />,
          },
        }
      : null
  )
}
