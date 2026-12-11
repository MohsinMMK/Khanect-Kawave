/**
 * The Quotes register's tabs and figures as data (owner decision,
 * 12 Dec 2026): which server stage each tab asks for, the tab counts from
 * `stage-counts` and the four figures from `quote-kpis`. The pieces on
 * screen are in `quote-register-summary.tsx`.
 */
import { useQuery } from "@tanstack/react-query"

import type { DatabaseFigure } from "@/components/database/database-figures"
import type { DatabaseStatusTabs } from "@/components/database/database-status-tabs"
import { formatCount, formatMoney } from "@/lib/money"
import type { SalesWorkStage, SalesWorkTotals } from "@/lib/types"

import type { QuoteQuery } from "./quote-register-source"
import type { QuoteStatusTab } from "./quote-search"
import {
  fetchQuoteStageCounts,
  quoteKpiKeys,
  type QuoteKpis,
  type QuoteStageCounts,
} from "./quotes-kpi-api"

export type QuoteTab = "all" | QuoteStatusTab

export const QUOTE_SUMMARY_STALE_MS = 30_000

/** The days the Approved and rate figures look back over. */
export const QUOTE_KPI_DAYS = 90

/**
 * The server stage of each tab. Sent is a sent quote still waiting on the
 * customer (not expired or declined).
 */
const TAB_STAGE: Record<QuoteStatusTab, SalesWorkStage> = {
  drafts: "draft",
  sent: "waiting",
  approved: "accepted",
  declined: "declined",
  expired: "expired",
}

/** The open view's query narrowed by the tab, which replaces its Stage. */
export function applyQuoteTab(
  query: QuoteQuery,
  tab: QuoteStatusTab | undefined
): QuoteQuery {
  return tab ? { ...query, stage: TAB_STAGE[tab] } : query
}

/** Every quote in each tab, for the register's search; null when unknown. */
export function useQuoteTabCounts(search: string) {
  return useQuery({
    queryKey: quoteKpiKeys.counts(search),
    queryFn: ({ signal }) => fetchQuoteStageCounts(search, signal),
    retry: false,
    staleTime: QUOTE_SUMMARY_STALE_MS,
  })
}

export function quoteStatusTabs(
  counts: QuoteStageCounts | null | undefined,
  value: QuoteTab,
  onChange: (tab: QuoteTab) => void
): DatabaseStatusTabs {
  return {
    label: "Quote status",
    tabs: [
      { value: "all", label: "All", count: counts?.all },
      { value: "drafts", label: "Drafts", count: counts?.drafts },
      { value: "sent", label: "Sent", count: counts?.sent },
      { value: "approved", label: "Approved", count: counts?.approved },
      { value: "declined", label: "Declined", count: counts?.declined },
      { value: "expired", label: "Expired", count: counts?.expired },
    ],
    value,
    onChange: (next) => onChange(next as QuoteTab),
  }
}

const LIFECYCLE_BUCKETS = [
  "draft",
  "issued",
  "accepted",
  "partially_fulfilled",
  "fulfilled",
  "cancelled",
] as const satisfies readonly (keyof SalesWorkTotals)[]

const STAGE_BUCKET: Partial<Record<SalesWorkStage, keyof SalesWorkTotals>> = {
  draft: "draft",
  issued: "issued",
  accepted: "accepted",
  partially_fulfilled: "partially_fulfilled",
  fulfilled: "fulfilled",
  cancelled: "cancelled",
  declined: "declined",
  expired: "expired",
  expiring: "expiring_soon",
}

/**
 * Count and total of every quote a query finds, from the stage summary.
 * Null when the summary has no bucket for it (Sent, a view on the shop's
 * own properties): the line then stays out rather than guess.
 */
export function quoteQueryTotals(
  totals: SalesWorkTotals,
  query: QuoteQuery
): { count: number; total: number } | null {
  if (query.cpFilters.length) return null
  const buckets: readonly (keyof SalesWorkTotals)[] = query.stage
    ? STAGE_BUCKET[query.stage]
      ? [STAGE_BUCKET[query.stage]!]
      : []
    : LIFECYCLE_BUCKETS
  if (!buckets.length) return null
  return buckets.reduce(
    (sum, bucket) => ({
      count: sum.count + totals[bucket].count,
      total: sum.total + Number(totals[bucket].total),
    }),
    { count: 0, total: 0 }
  )
}

export const quotesNote = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "quote" : "quotes"}`

/** The rate as a whole percent; the server sends a share from 0 to 1. */
const percent = (rate: number) => Math.round(rate * 100)

function rateChange(kpis: QuoteKpis): string | null {
  if (kpis.approval_rate === null || kpis.approval_rate_prev === null) {
    return null
  }
  const now = percent(kpis.approval_rate)
  const before = percent(kpis.approval_rate_prev)
  if (now === before) return `Same as the ${QUOTE_KPI_DAYS} days before`
  return `${now > before ? "Up" : "Down"} from ${before}%`
}

/** "6 hours", "1 day", "2.5 days". */
export function approveTime(hours: number): string {
  if (hours < 24) {
    const whole = Math.max(1, Math.round(hours))
    return `${whole} ${whole === 1 ? "hour" : "hours"}`
  }
  const days = Math.round((hours / 24) * 10) / 10
  return `${days} ${days === 1 ? "day" : "days"}`
}

/** The four figures, from `GET /api/sales-work/quote-kpis`. */
export function quoteFigures(kpis: QuoteKpis): DatabaseFigure[] {
  return [
    {
      id: "open",
      label: "Open quotes",
      value: formatMoney(kpis.open.total),
      note: quotesNote(kpis.open.count),
    },
    {
      id: "approved",
      label: `Approved, ${QUOTE_KPI_DAYS} days`,
      value: formatMoney(kpis.approved.total),
      note: quotesNote(kpis.approved.count),
      series: kpis.approved.series.map((point) => Number(point.amount)),
    },
    {
      id: "rate",
      label: "Approval rate",
      value:
        kpis.approval_rate === null ? "—" : `${percent(kpis.approval_rate)}%`,
      note: rateChange(kpis),
    },
    {
      id: "time",
      label: "Time to approve",
      value:
        kpis.median_hours_to_approve === null
          ? "—"
          : approveTime(kpis.median_hours_to_approve),
      note: `Last ${QUOTE_KPI_DAYS} days`,
    },
  ]
}
