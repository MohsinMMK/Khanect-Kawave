import { fetchViewSets, saveViewSet } from "@/lib/database-views"
import { apiRequest } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"

/*
 * The Dashboard's own requests (docs/api.md). The money figures, the
 * monthly and daily series, the payment mix and the activity log come from
 * newer server routes; until a route answers, its card shows "—" or says it
 * is not available, so the page works before and after they arrive.
 * Dashboards are kept with the person's saved views under one register.
 */

/** Where the dashboards are kept in the saved views (one view per tab). */
export const DASHBOARDS_REGISTER = "kawave.dashboards.v1"

export type SeriesPoint = { period_end: string; amount: string; count: number }

type KpiBucket = { count: number; amount: string; series: SeriesPoint[] }

/** `GET /api/documents/sales-kpis`. */
export type SalesKpis = {
  business_date: string
  currency: string
  owed: KpiBucket
  overdue: KpiBucket
  due_next_30: KpiBucket
  collected_month: {
    amount: string
    prev_amount: string
    change_pct: string | number | null
    series: SeriesPoint[]
  }
}

export function fetchSalesKpis() {
  return apiRequest<SalesKpis>("GET", "/api/documents/sales-kpis")
}

/** `GET /api/sales-work/quote-kpis`: open quotes, among others. */
export type QuoteKpis = {
  open: { count: number; total: string }
}

export function fetchQuoteKpis() {
  return apiRequest<QuoteKpis>("GET", "/api/sales-work/quote-kpis?days=90")
}

/** One month of `sales_vs_collected_monthly`, oldest first. */
export type MonthlyPoint = { month: string; sales: string; collected: string }
/** One part of `payment_mix`. */
export type PaymentMixPart = {
  method: string
  amount: string
  share: string | number
}
/** One day of `daily_sales_series`, oldest first. */
export type DailyPoint = {
  date?: string
  day?: string
  period_end?: string
  amount?: string
  net_sales?: string
  count?: number
}

type ReportRows<Row> = { rows?: Row[] } | Row[]

/** A report's rows whether the server sends `{rows}` or a bare list. */
function rowsOf<Row>(answer: ReportRows<Row>): Row[] {
  if (Array.isArray(answer)) return answer
  return Array.isArray(answer?.rows) ? answer.rows : []
}

function reportPath(kind: string, filters: Record<string, string> = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(filters))
    if (value) search.set(key, value)
  const query = search.toString()
  return `/api/reports/operational/${kind}${query ? `?${query}` : ""}`
}

export async function fetchMonthlySalesCollected() {
  return rowsOf(
    await apiRequest<ReportRows<MonthlyPoint>>(
      "GET",
      reportPath("sales_vs_collected_monthly")
    )
  )
}

export async function fetchPaymentMix(from: string, to: string) {
  return rowsOf(
    await apiRequest<ReportRows<PaymentMixPart>>(
      "GET",
      reportPath("payment_mix", { from_date: from, to_date: to })
    )
  )
}

export async function fetchDailySales() {
  return rowsOf(
    await apiRequest<ReportRows<DailyPoint>>(
      "GET",
      reportPath("daily_sales_series")
    )
  )
}

/** One entry of `GET /api/activity-log`. */
export type ActivityLogEvent = {
  id: string
  at: string
  actor_name: string | null
  category: "sales" | "stock" | "money" | "team" | "settings"
  action: string
  summary: string
  entity_kind: string | null
  entity_id: string | null
}

export function fetchRecentActivity() {
  return apiRequest<{ events: ActivityLogEvent[] }>("GET", "/api/activity-log")
}

/** The saved dashboards as they were read: the views and their version. */
export type SavedDashboards = {
  personal: { views: unknown; version: number | null } | null
  shared: { views: unknown } | null
}

export async function fetchSavedDashboards(): Promise<SavedDashboards> {
  const sets = await fetchViewSets()
  const personal = sets.personal?.[DASHBOARDS_REGISTER]
  const shared = sets.shared?.[DASHBOARDS_REGISTER]
  return {
    personal: personal
      ? { views: personal.views, version: personal.version ?? null }
      : null,
    shared: shared ? { views: shared.views } : null,
  }
}

/** Replaces the person's own dashboards; answers the new version. */
export function saveDashboards(
  dashboards: readonly unknown[],
  expectedVersion: number | null,
  options: { keepalive?: boolean } = {}
) {
  return saveViewSet(
    DASHBOARDS_REGISTER,
    "personal",
    dashboards,
    expectedVersion,
    options
  )
}

export const dashboardKeys = {
  get saved() {
    return businessQueryKey(["dashboards", "saved"] as const)
  },
  get salesKpis() {
    return businessQueryKey(["dashboards", "sales-kpis"] as const)
  },
  get quoteKpis() {
    return businessQueryKey(["dashboards", "quote-kpis"] as const)
  },
  get monthly() {
    return businessQueryKey(["dashboards", "sales-collected-monthly"] as const)
  },
  paymentMix: (from: string, to: string) =>
    businessQueryKey(["dashboards", "payment-mix", from, to] as const),
  get daily() {
    return businessQueryKey(["dashboards", "daily-sales"] as const)
  },
  get activity() {
    return businessQueryKey(["dashboards", "activity"] as const)
  },
  get salesSummary() {
    return businessQueryKey(["dashboards", "sales-summary"] as const)
  },
  get stockValuation() {
    return businessQueryKey(["dashboards", "stock-valuation"] as const)
  },
  get quoteSummary() {
    return businessQueryKey(["dashboards", "quote-summary"] as const)
  },
}
