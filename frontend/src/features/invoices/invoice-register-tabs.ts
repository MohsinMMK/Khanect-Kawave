/**
 * The Invoices register's tabs and figures as data: which tabs show, what a
 * tab asks the server for, and the four figures from `sales-kpis`. The
 * pieces on screen are in `invoice-register-summary.tsx`.
 */
import type { ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"

import type { DatabaseFigure } from "@/components/database/database-figures"
import type { DatabaseStatusTabs } from "@/components/database/database-status-tabs"
import { formatCount, formatMoney } from "@/lib/money"

import type { InvoiceQuery } from "./invoice-register-source"
import type { InvoiceStatusTab } from "./invoice-search"
import {
  fetchInvoiceRegisterCounts,
  invoiceKpiKeys,
  type InvoiceRegisterCounts,
  type KpiPoint,
  type SalesKpis,
} from "./invoices-kpi-api"

/** A tab of the register: All, Drafts or a status tab. */
export type InvoiceTab = "all" | "drafts" | InvoiceStatusTab

/** The pieces the Invoices page adds to its invoices and drafts registers. */
export type InvoiceRegisterSummary = {
  statusTabs: DatabaseStatusTabs
  figures: ReactNode
}

export const SUMMARY_STALE_MS = 30_000

/** The server payment state of a status tab. */
const TAB_PAYMENT: Record<
  Exclude<InvoiceStatusTab, "upcoming">,
  "open" | "overdue" | "paid"
> = { sent: "open", overdue: "overdue", paid: "paid" }

/**
 * The open view's query narrowed by the status tab. A tab stands in for the
 * view's Payment filter; the view's other rules still apply. Returns have
 * no payment state, so a tab leaves them alone.
 */
export function applyInvoiceTab(
  query: InvoiceQuery,
  tab: InvoiceStatusTab | undefined
): InvoiceQuery {
  if (!tab || query.scope !== "sale") return query
  if (tab === "upcoming") return { ...query, payment: [], dueSoon: true }
  return { ...query, payment: [TAB_PAYMENT[tab]] }
}

/** Every invoice in each tab, for the register's search; null when unknown. */
export function useInvoiceTabCounts(search: string, enabled = true) {
  return useQuery({
    queryKey: invoiceKpiKeys.counts(search),
    queryFn: ({ signal }) => fetchInvoiceRegisterCounts(search, signal),
    enabled,
    retry: false,
    staleTime: SUMMARY_STALE_MS,
  })
}

/**
 * The tabs. Upcoming shows only once the server has counted it: an older
 * server cannot list invoices due soon.
 */
export function invoiceStatusTabs(
  counts: InvoiceRegisterCounts | null | undefined,
  value: InvoiceTab,
  onChange: (tab: InvoiceTab) => void
): DatabaseStatusTabs {
  const tabs: DatabaseStatusTabs["tabs"] = [
    { value: "all", label: "All", count: counts?.all },
    { value: "drafts", label: "Drafts", count: counts?.drafts },
    { value: "sent", label: "Sent", count: counts?.sent },
    { value: "overdue", label: "Overdue", count: counts?.overdue },
    { value: "paid", label: "Paid", count: counts?.paid },
    ...(counts || value === "upcoming"
      ? [{ value: "upcoming", label: "Upcoming", count: counts?.upcoming }]
      : []),
  ]
  return {
    label: "Invoice status",
    tabs,
    value,
    onChange: (next) => onChange(next as InvoiceTab),
  }
}

const seriesOf = (points: readonly KpiPoint[]) =>
  points.map((point) => Number(point.amount))

export const invoicesNote = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "invoice" : "invoices"}`

/** "November": the shop month before the business date's. */
function previousMonthName(businessDate: string): string | null {
  const [year, month] = businessDate.split("-").map(Number)
  if (!year || !month) return null
  return new Intl.DateTimeFormat("en", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 2, 1)))
}

/** "+21% on November", "−4% on November" or "Same as November". */
function collectedChange(kpis: SalesKpis): string | null {
  const change = kpis.collected_month.change_pct
  const month = previousMonthName(kpis.business_date)
  if (change === null || !month) return null
  const rounded = Math.round(Number(change))
  if (rounded === 0) return `Same as ${month}`
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}% on ${month}`
}

/** The four figures, from `GET /api/documents/sales-kpis`. */
export function invoiceFigures(kpis: SalesKpis): DatabaseFigure[] {
  return [
    {
      id: "owed",
      label: "Owed to you",
      value: formatMoney(kpis.owed.amount),
      note: invoicesNote(kpis.owed.count),
      series: seriesOf(kpis.owed.series),
    },
    {
      id: "overdue",
      label: "Overdue",
      value: formatMoney(kpis.overdue.amount),
      // Red only while something is late.
      tone: Number(kpis.overdue.amount) > 0 ? "destructive" : "default",
      note: invoicesNote(kpis.overdue.count),
      series: seriesOf(kpis.overdue.series),
    },
    {
      id: "collected",
      label: "Collected this month",
      value: formatMoney(kpis.collected_month.amount),
      note: collectedChange(kpis),
      series: seriesOf(kpis.collected_month.series),
    },
    {
      id: "due-30",
      label: "Due in 30 days",
      value: formatMoney(kpis.due_next_30.amount),
      note: invoicesNote(kpis.due_next_30.count),
      series: seriesOf(kpis.due_next_30.series),
    },
  ]
}
