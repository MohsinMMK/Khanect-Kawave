import { useContext, useMemo, useState, type ReactNode } from "react"
import { Notification03Icon, PackageIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { cn } from "cn"

import {
  chartNumber,
  compactNumber,
  hourLabel,
} from "@/components/charts/chart-format"
import { CHART_DOT, type DonutTone } from "@/components/charts/chart-tones"
import { Donut } from "@/components/charts/donut"
import { HourColumns } from "@/components/charts/hour-columns"
import { LineChart } from "@/components/charts/line-chart"
import { RankedBars } from "@/components/charts/ranked-bars"
import { Sparkline } from "@/components/charts/sparkline"
import { StackedBar, type StackedPart } from "@/components/charts/stacked-bar"
import { IconTile } from "@/components/icon-tile"
import { AmountFigure } from "@/components/money-text"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ApiRequestError } from "@/lib/http"
import { documentDeliveryOn } from "@/features/documents/document-delivery-on"
import { SendReminderDialog } from "@/features/invoices/send-reminder-dialog"
import { presetDates } from "@/features/reports/report-period"
import {
  fetchDocument,
  fetchDueQueue,
  fetchHomeSummary,
  fetchOperationalReport,
  fetchReorderPlanning,
  fetchSalesSummary,
  fetchSalesWorkSummary,
  fetchStockValuation,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useLanguage, useT, type MessageKey } from "@/lib/i18n/i18n"
import {
  addMoney,
  compareMoney,
  divideMoney,
  formatMoney,
  subMoney,
  sumMoney,
  zeroMoney,
} from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { formatShopTime, shopDay } from "@/lib/shop-time"
import type {
  DueQueueRow,
  OperationalReportKind,
  OperationalReportRow,
} from "@/lib/types"
import { useBusinessToday } from "@/lib/use-business-today"

import {
  dashboardKeys,
  fetchDailySales,
  fetchMonthlySalesCollected,
  fetchPaymentMix,
  fetchQuoteKpis,
  fetchRecentActivity,
  fetchSalesKpis,
  invoiceKpiKeys,
  QUOTE_KPI_DAYS,
  quoteKpiKeys,
} from "./dashboard-api"
import {
  CardFrame,
  CardLink,
  CardState,
  CardTitle,
  PeriodSwitch,
} from "./dashboard-card-frame"
import { CardChromeContext } from "./dashboard-chrome"
import { cardDefinition } from "./dashboard-catalogue"
import type { DashboardCard } from "./dashboard-layout"

/*
 * What each Dashboard card shows (docs/workspaces.md "Dashboard"). Every
 * figure comes from the shop's own records; a card whose figures are not
 * served yet shows "—" or says so, and never makes a number up.
 */

const count = new Intl.NumberFormat("en-GB")

/** Newer routes answer 404 (or refuse) until they are in place: no retries. */
const ONCE = { retry: false, refetchOnWindowFocus: false } as const

/**
 * A failed load: a route the server does not serve yet (it answers 404 or
 * refuses) says so; any other failure can be tried again.
 */
function failedState(error: unknown): "missing" | "error" {
  return error instanceof ApiRequestError &&
    (error.status === 404 || error.status === 403 || error.status === 405)
    ? "missing"
    : "error"
}

type CardProps = {
  card: DashboardCard
  onPeriod: (period: string) => void
}

/** The card for one kind, inside the grid's frame. */
export function DashboardCardBody(props: CardProps) {
  switch (props.card.kind) {
    case "sales_today":
      return <SalesTodayCard {...props} />
    case "collected_month":
      return <CollectedCard {...props} />
    case "owed":
      return <OwedCard {...props} />
    case "overdue":
      return <OverdueCard {...props} />
    case "stock_value":
      return <StockValueCard {...props} />
    case "open_quotes":
      return <OpenQuotesCard {...props} />
    case "devices_in_stock":
      return <DevicesCard {...props} />
    case "sales_collected":
      return <SalesCollectedCard {...props} />
    case "payment_mix":
      return <PaymentMixCard {...props} />
    case "sales_by_hour":
      return <ByHourCard {...props} />
    case "top_items":
      return <RankedCard {...props} report="sales_by_item" link="/reports" />
    case "sales_by_staff":
      return <RankedCard {...props} report="sales_by_cashier" link="/reports" />
    case "owed_by_age":
      return <OwedByAgeCard {...props} />
    case "overdue_invoices":
      return <OverdueInvoicesCard {...props} />
    case "running_low":
      return <RunningLowCard {...props} />
    case "recent_activity":
      return <ActivityCard {...props} />
  }
}

function useTitle(card: DashboardCard) {
  const t = useT()
  return t(cardDefinition(card.kind).title)
}

function periodOf(card: DashboardCard) {
  const definition = cardDefinition(card.kind)
  const chosen = definition.periods?.find(
    (period) => period.value === card.period
  )
  return chosen?.value ?? definition.defaultPeriod ?? ""
}

/* ---- Figures ------------------------------------------------------------ */

/**
 * A figure: its name with a small trend at the end, the amount, and one
 * line under it. "—" when the figure is not served; a skeleton while it
 * loads.
 */
function Figure({
  card,
  title,
  value,
  sub,
  spark,
  sparkTone = "cyan",
  loading = false,
}: {
  card: DashboardCard
  title: string
  value: string | null
  sub?: ReactNode
  spark?: readonly number[]
  sparkTone?: "cyan" | "neutral"
  loading?: boolean
}) {
  const { editBar } = useContext(CardChromeContext)
  return (
    <div
      className="flex h-full min-h-0 flex-col justify-center gap-1 px-4 py-3"
      data-figure={card.kind}
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <CardTitle muted>{title}</CardTitle>
        {editBar ??
          (spark && spark.length > 1 ? (
            <Sparkline
              values={spark}
              tone={sparkTone}
              className="max-sm:hidden"
            />
          ) : null)}
      </div>
      {loading ? (
        <Skeleton className="h-7 w-32" />
      ) : (
        <p
          className="min-w-0 @3xl/dashboard:truncate"
          title={value ?? undefined}
        >
          <AmountFigure>{value ?? "—"}</AmountFigure>
        </p>
      )}
      {loading ? (
        <Skeleton className="h-4 w-24" />
      ) : sub ? (
        <p className="truncate text-xs text-muted-foreground">{sub}</p>
      ) : null}
    </div>
  )
}

function seriesAmounts(
  series: readonly { amount?: string }[] | undefined
): number[] {
  return (series ?? []).map((point) => chartNumber(point.amount))
}

function useHomeSummary() {
  return useQuery({ queryKey: keys.homeSummary, queryFn: fetchHomeSummary })
}

function useKpis() {
  return useQuery({
    queryKey: invoiceKpiKeys.kpis(),
    queryFn: ({ signal }) => fetchSalesKpis(signal),
    ...ONCE,
  })
}

/** Open and overdue amounts from the invoices summary, for before sales-kpis. */
function useInvoiceSummary(enabled: boolean) {
  return useQuery({
    queryKey: dashboardKeys.salesSummary,
    queryFn: () => fetchSalesSummary(),
    enabled,
    ...ONCE,
  })
}

function SalesTodayCard({ card }: CardProps) {
  const t = useT()
  const summary = useHomeSummary()
  const daily = useQuery({
    queryKey: dashboardKeys.daily,
    queryFn: fetchDailySales,
    ...ONCE,
  })
  const data = summary.data
  const average = data ? divideMoney(data.sales_total, data.transactions) : null
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={summary.isPending}
      value={data ? formatMoney(data.sales_total) : null}
      sub={
        data
          ? average
            ? t("dashboard.sub.salesToday", {
                count: count.format(data.transactions),
                average: formatMoney(average),
              })
            : t("dashboard.sub.sales", { count: "0" })
          : null
      }
      spark={(daily.data ?? []).map((point) => chartNumber(point.sales))}
    />
  )
}

function monthName(date: string, language: string) {
  const [year, month] = date.split("-").map(Number)
  if (!year || !month) return ""
  return new Intl.DateTimeFormat(language === "ar" ? "ar" : "en-GB", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)))
}

function previousMonth(date: string) {
  const [year, month] = date.split("-").map(Number)
  if (!year || !month) return ""
  const back = new Date(Date.UTC(year, month - 2, 1))
  return back.toISOString().slice(0, 10)
}

function CollectedCard({ card }: CardProps) {
  const t = useT()
  const language = useLanguage()
  const kpis = useKpis()
  const collected = kpis.data?.collected_month
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={kpis.isPending}
      value={collected ? formatMoney(collected.amount) : null}
      sub={
        collected && kpis.data
          ? t("dashboard.sub.prevMonth", {
              amount: formatMoney(collected.prev_amount),
              month: monthName(
                previousMonth(kpis.data.business_date),
                language
              ),
            })
          : null
      }
      spark={seriesAmounts(collected?.series)}
    />
  )
}

/** Owed and overdue: sales-kpis when served, else the invoices summary. */
function useOwed() {
  const kpis = useKpis()
  // Older servers: no sales-kpis (null) or a failed read.
  const missing = kpis.isError || kpis.data === null
  const fallback = useInvoiceSummary(missing)
  if (kpis.data)
    return {
      loading: false,
      owed: kpis.data.owed.amount,
      overdue: kpis.data.overdue.amount,
      overdueCount: kpis.data.overdue.count,
      owedSeries: seriesAmounts(kpis.data.owed.series),
      overdueSeries: seriesAmounts(kpis.data.overdue.series),
    }
  if (fallback.data)
    return {
      loading: false,
      owed: addMoney(fallback.data.open.amount, fallback.data.overdue.amount),
      overdue: fallback.data.overdue.amount,
      overdueCount: fallback.data.overdue.count,
      owedSeries: [],
      overdueSeries: [],
    }
  return {
    loading: kpis.isPending || (missing && fallback.isPending),
    owed: null,
    overdue: null,
    overdueCount: null,
    owedSeries: [],
    overdueSeries: [],
  }
}

function OwedCard({ card }: CardProps) {
  const t = useT()
  const owed = useOwed()
  const late =
    owed.overdue !== null && compareMoney(owed.overdue, zeroMoney()) > 0
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={owed.loading}
      value={owed.owed ? formatMoney(owed.owed) : null}
      sub={
        owed.overdue === null ? null : late ? (
          <span className="text-destructive-foreground">
            {t("dashboard.sub.overdue", { amount: formatMoney(owed.overdue) })}
          </span>
        ) : (
          t("dashboard.sub.noneOverdue")
        )
      }
      spark={owed.owedSeries}
      sparkTone="neutral"
    />
  )
}

function OverdueCard({ card }: CardProps) {
  const t = useT()
  const owed = useOwed()
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={owed.loading}
      value={owed.overdue ? formatMoney(owed.overdue) : null}
      sub={
        owed.overdueCount === null
          ? null
          : t("dashboard.sub.invoices", {
              count: count.format(owed.overdueCount),
            })
      }
      spark={owed.overdueSeries}
      sparkTone="neutral"
    />
  )
}

function useReorder() {
  return useQuery({
    queryKey: keys.reorderPlanning,
    queryFn: fetchReorderPlanning,
    ...ONCE,
  })
}

function StockValueCard({ card }: CardProps) {
  const t = useT()
  const stock = useQuery({
    queryKey: dashboardKeys.stockValuation,
    queryFn: fetchStockValuation,
    ...ONCE,
  })
  const reorder = useReorder()
  const data = stock.data
  const units = data
    ? data.devices.length +
      data.accessories.reduce(
        (sum, line) => sum + Math.max(0, chartNumber(line.quantity)),
        0
      )
    : null
  const low = reorder.data?.filter((row) => row.needs_reorder).length
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={stock.isPending}
      value={data ? formatMoney(data.total) : null}
      sub={
        units === null
          ? null
          : low === undefined
            ? t("dashboard.sub.units", { units: count.format(units) })
            : t("dashboard.sub.stock", {
                units: count.format(units),
                low: count.format(low),
              })
      }
    />
  )
}

function OpenQuotesCard({ card }: CardProps) {
  const t = useT()
  const kpis = useQuery({
    queryKey: quoteKpiKeys.kpis(QUOTE_KPI_DAYS),
    queryFn: ({ signal }) => fetchQuoteKpis(QUOTE_KPI_DAYS, signal),
    ...ONCE,
  })
  // Older servers: no quote-kpis (null) or a failed read.
  const missing = kpis.isError || kpis.data === null
  const summary = useQuery({
    queryKey: dashboardKeys.quoteSummary,
    queryFn: () => fetchSalesWorkSummary({ kind: "quote" }),
    enabled: missing,
    ...ONCE,
  })
  let open: { count: number; total: string } | null = kpis.data?.open ?? null
  if (!open && summary.data) {
    // Sent quotes still waiting: sent, less those declined or expired.
    const { issued, declined, expired } = summary.data
    open = {
      count: Math.max(0, issued.count - declined.count - expired.count),
      total: subMoney(issued.total, addMoney(declined.total, expired.total)),
    }
  }
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={kpis.isPending || (missing && summary.isPending)}
      value={open ? formatMoney(open.total) : null}
      sub={
        open
          ? t("dashboard.sub.quotes", { count: count.format(open.count) })
          : null
      }
    />
  )
}

function DevicesCard({ card }: CardProps) {
  const t = useT()
  const summary = useHomeSummary()
  return (
    <Figure
      card={card}
      title={useTitle(card)}
      loading={summary.isPending}
      value={summary.data ? count.format(summary.data.available_devices) : null}
      sub={summary.data ? t("dashboard.sub.ready") : null}
    />
  )
}

/* ---- Charts ------------------------------------------------------------- */

function Legend({
  items,
}: {
  items: readonly { label: string; tone: DonutTone }[]
}) {
  return (
    <ul className="flex flex-wrap items-center gap-4 pb-2 text-xs text-muted-foreground">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={cn("size-2 rounded-full", CHART_DOT[item.tone])}
          />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

const MONTH_COUNT: Record<string, number> = { "3m": 3, "6m": 6, "12m": 12 }

function shortMonth(value: string, language: string) {
  const [year, month] = value.split("-").map(Number)
  if (!year || !month) return value
  return new Intl.DateTimeFormat(language === "ar" ? "ar" : "en-GB", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)))
}

function SalesCollectedCard({ card, onPeriod }: CardProps) {
  const t = useT()
  const language = useLanguage()
  const title = useTitle(card)
  const period = periodOf(card)
  const monthly = useQuery({
    queryKey: dashboardKeys.monthly,
    queryFn: fetchMonthlySalesCollected,
    ...ONCE,
  })
  const points = (monthly.data ?? []).slice(-(MONTH_COUNT[period] ?? 12))
  const definition = cardDefinition(card.kind)
  return (
    <CardFrame
      title={title}
      actions={
        <>
          <PeriodSwitch
            title={title}
            periods={definition.periods ?? []}
            value={period}
            onChange={onPeriod}
          />
          <CardLink to="/invoices" label={t("dashboard.link.invoices")} />
        </>
      }
    >
      {monthly.isPending ? (
        <CardState state="loading" />
      ) : monthly.isError ? (
        <CardState
          state={failedState(monthly.error)}
          onRetry={() => void monthly.refetch()}
        />
      ) : points.length < 2 ? (
        <CardState state="empty" emptyText={t("dashboard.empty")} />
      ) : (
        <>
          <Legend
            items={[
              { label: t("dashboard.legend.sales"), tone: "cyan" },
              { label: t("dashboard.legend.collected"), tone: "neutral" },
            ]}
          />
          <LineChart
            label={title}
            className="h-44 @3xl/dashboard:h-auto @3xl/dashboard:flex-1"
            labels={points.map((point) => shortMonth(point.month, language))}
            series={[
              {
                id: "sales",
                label: t("dashboard.legend.sales"),
                values: points.map((point) => chartNumber(point.sales)),
                tone: "cyan",
              },
              {
                id: "collected",
                label: t("dashboard.legend.collected"),
                values: points.map((point) => chartNumber(point.collected)),
                tone: "neutral",
              },
            ]}
            describe={(index) => {
              const point = points[index]!
              return t("dashboard.chartValue", {
                month: shortMonth(point.month, language),
                sales: formatMoney(point.sales),
                collected: formatMoney(point.collected),
              })
            }}
          />
        </>
      )}
    </CardFrame>
  )
}

const METHOD_LABEL: Record<string, MessageKey> = {
  cash: "dashboard.method.cash",
  card: "dashboard.method.card",
  bank_transfer: "dashboard.method.transfer",
  transfer: "dashboard.method.transfer",
  on_account: "dashboard.method.account",
  account: "dashboard.method.account",
}

const DONUT_TONES: readonly DonutTone[] = [
  "cyan",
  "cyan-deep",
  "neutral",
  "neutral-quiet",
]

/** `share` is the server's one-decimal percent ("42.5"). */
function percent(share: number) {
  return `${Math.round(share)}%`
}

function PaymentMixCard({ card }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const today = useBusinessToday()
  const dates = today ? presetDates("this-month", today) : null
  const mix = useQuery({
    queryKey: dashboardKeys.paymentMix(dates?.from ?? "", dates?.to ?? ""),
    queryFn: () => fetchPaymentMix(dates!.from, dates!.to),
    enabled: dates !== null,
    ...ONCE,
  })
  const parts = useMemo(() => {
    const rows = [...(mix.data ?? [])].sort(
      (a, b) => chartNumber(b.amount) - chartNumber(a.amount)
    )
    // Four parts at most: the rest join Other.
    const head = rows.slice(0, rows.length > 4 ? 3 : 4)
    const rest = rows.slice(head.length)
    const shown = head.map((row) => ({
      id: row.method,
      label: METHOD_LABEL[row.method]
        ? t(METHOD_LABEL[row.method]!)
        : row.method || t("dashboard.method.other"),
      amount: row.amount,
      share: chartNumber(row.share),
    }))
    if (rest.length)
      shown.push({
        id: "other",
        label: t("dashboard.method.other"),
        amount: sumMoney(rest.map((row) => row.amount)),
        share: rest.reduce((sum, row) => sum + chartNumber(row.share), 0),
      })
    return shown.map((part, index) => ({ ...part, tone: DONUT_TONES[index]! }))
  }, [mix.data, t])
  const total = sumMoney(parts.map((part) => part.amount))
  return (
    <CardFrame
      title={title}
      actions={<CardLink to="/money" label={t("dashboard.link.payments")} />}
    >
      {mix.isPending ? (
        <CardState state="loading" />
      ) : mix.isError ? (
        <CardState
          state={failedState(mix.error)}
          onRetry={() => void mix.refetch()}
        />
      ) : !parts.length ? (
        <CardState state="empty" emptyText={t("dashboard.noPayments")} />
      ) : (
        <div className="flex flex-1 flex-wrap items-center gap-4">
          <Donut
            parts={parts.map((part) => ({
              id: part.id,
              value: chartNumber(part.amount),
              tone: part.tone,
            }))}
          >
            <AmountFigure>{compactNumber(chartNumber(total))}</AmountFigure>
            <span className="text-xs text-muted-foreground">
              {t("dashboard.sub.thisMonth")}
            </span>
          </Donut>
          <ul
            aria-label={title}
            className="flex min-w-36 flex-1 flex-col gap-1"
          >
            {parts.map((part) => (
              <li
                key={part.id}
                className="flex min-h-7 items-center gap-2 text-sm"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    CHART_DOT[part.tone]
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{part.label}</span>
                <span className="font-medium tabular-nums">
                  {compactNumber(chartNumber(part.amount))}
                </span>
                <span className="w-10 text-end text-muted-foreground tabular-nums">
                  {percent(part.share)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </CardFrame>
  )
}

/** One operational report for a card's period; the last one stays while the next loads. */
function useCardReport(
  kind: OperationalReportKind,
  period: string,
  enabled = true
) {
  const today = useBusinessToday()
  const preset =
    period === "today" ? "today" : period === "7d" ? "last-7" : "last-30"
  const dates = today ? presetDates(preset, today) : null
  return useQuery({
    queryKey: keys.operationalReport(kind, {
      from_date: dates?.from ?? "",
      to_date: dates?.to ?? "",
      view: "dashboard",
    }),
    queryFn: () =>
      fetchOperationalReport(kind, {
        from_date: dates?.from,
        to_date: dates?.to,
      }),
    enabled: enabled && dates !== null,
    placeholderData: keepPreviousData,
  })
}

function netValue(row: OperationalReportRow) {
  return chartNumber(row.net_sales)
}

function ByHourCard({ card, onPeriod }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const period = periodOf(card)
  const report = useCardReport("sales_by_hour", period)
  const rows = report.data?.rows ?? []
  return (
    <CardFrame
      title={title}
      actions={
        <>
          <PeriodSwitch
            title={title}
            periods={cardDefinition(card.kind).periods ?? []}
            value={period}
            onChange={onPeriod}
          />
          <CardLink to="/reports" label={t("dashboard.link.reports")} />
        </>
      }
    >
      {report.isPending ? (
        <CardState state="loading" />
      ) : report.isError ? (
        <CardState state="error" onRetry={() => void report.refetch()} />
      ) : !rows.length ? (
        <CardState state="empty" emptyText={t("dashboard.empty")} />
      ) : (
        <div
          aria-busy={report.isPlaceholderData || undefined}
          className={cn(
            "flex min-h-0 flex-1 flex-col transition-opacity motion-reduce:transition-none",
            report.isPlaceholderData && "opacity-60"
          )}
        >
          <HourColumns
            label={title}
            className="h-40 @3xl/dashboard:h-auto @3xl/dashboard:flex-1"
            highlightPeak
            columns={rows.map((row) => ({
              hour: row.hour ?? 0,
              value: netValue(row),
              description: t("dashboard.hourValue", {
                hour: row.label ?? hourLabel(row.hour ?? 0),
                amount: formatMoney(row.net_sales ?? zeroMoney()),
                count: count.format(row.sales_count ?? 0),
              }),
            }))}
          />
        </div>
      )}
    </CardFrame>
  )
}

/** How many list rows a card of this height holds (56px rows under a 44px title). */
function rowsFor(card: DashboardCard, rowHeight = 56) {
  const pixels = card.h * 56 + (card.h - 1) * 12 - 44 - 8
  return Math.max(1, Math.floor(pixels / rowHeight))
}

function RankedCard({
  card,
  onPeriod,
  report: kind,
  link,
}: CardProps & { report: OperationalReportKind; link: string }) {
  const t = useT()
  const title = useTitle(card)
  const period = periodOf(card)
  const { user } = useAuth()
  const report = useCardReport(kind, period, Boolean(user))
  const rows = report.data?.rows ?? []
  const shown = rows.slice(0, rowsFor(card, 42))
  return (
    <CardFrame
      title={title}
      actions={
        <>
          <PeriodSwitch
            title={title}
            periods={cardDefinition(card.kind).periods ?? []}
            value={period}
            onChange={onPeriod}
          />
          <CardLink to={link} label={t("dashboard.link.reports")} />
        </>
      }
    >
      {report.isPending ? (
        <CardState state="loading" />
      ) : report.isError ? (
        <CardState state="error" onRetry={() => void report.refetch()} />
      ) : !rows.length ? (
        <CardState state="empty" emptyText={t("dashboard.empty")} />
      ) : (
        <div
          aria-busy={report.isPlaceholderData || undefined}
          className={cn(
            "transition-opacity motion-reduce:transition-none",
            report.isPlaceholderData && "opacity-60"
          )}
        >
          <RankedBars
            label={title}
            highlightFirst
            bars={shown.map((row) => ({
              id: row.id,
              label: row.label ?? "",
              value: netValue(row),
              valueLabel: formatMoney(row.net_sales ?? zeroMoney()),
            }))}
          />
        </div>
      )}
    </CardFrame>
  )
}

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
function daysBetween(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0
  return Math.round((end - start) / 86_400_000)
}

function useReceivables() {
  return useQuery({
    queryKey: keys.dueQueue("receivable"),
    queryFn: () => fetchDueQueue("receivable"),
  })
}

const AGE_BUCKETS: readonly {
  id: string
  label: MessageKey
  tone: StackedPart["tone"]
  from: number
  to: number
}[] = [
  {
    id: "not-due",
    label: "dashboard.age.notDue",
    tone: "cyan",
    from: -Infinity,
    to: 0,
  },
  {
    id: "1-30",
    label: "dashboard.age.1to30",
    tone: "cyan-deep",
    from: 1,
    to: 30,
  },
  {
    id: "31-60",
    label: "dashboard.age.31to60",
    tone: "neutral-quiet",
    from: 31,
    to: 60,
  },
  {
    id: "61-90",
    label: "dashboard.age.61to90",
    tone: "neutral",
    from: 61,
    to: 90,
  },
  {
    id: "90+",
    label: "dashboard.age.over90",
    tone: "alert",
    from: 91,
    to: Infinity,
  },
]

function OwedByAgeCard({ card }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const today = useBusinessToday()
  const receivables = useReceivables()
  const { editBar } = useContext(CardChromeContext)
  const rows = receivables.data ?? []
  const parts: StackedPart[] = AGE_BUCKETS.map((bucket) => {
    const amounts = rows
      .filter((row) => {
        const late = row.due_on && today ? daysBetween(row.due_on, today) : 0
        return late >= bucket.from && late <= bucket.to
      })
      .map((row) => row.open_amount)
    const amount = amounts.length ? sumMoney(amounts) : zeroMoney()
    return {
      id: bucket.id,
      label: t(bucket.label),
      value: chartNumber(amount),
      valueLabel: formatMoney(amount),
      tone: bucket.tone,
    }
  })
  const total = rows.length
    ? sumMoney(rows.map((row) => row.open_amount))
    : zeroMoney()
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-4 py-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <CardTitle muted>{title}</CardTitle>
        {editBar ?? (
          <span className="text-sm font-medium tabular-nums">
            {receivables.data ? formatMoney(total) : ""}
          </span>
        )}
      </div>
      {receivables.isPending ? (
        <CardState state="loading" />
      ) : receivables.isError ? (
        <CardState state="error" onRetry={() => void receivables.refetch()} />
      ) : !rows.length ? (
        <CardState state="empty" emptyText={t("dashboard.nothingOwed")} />
      ) : (
        <StackedBar label={title} parts={parts} />
      )}
    </div>
  )
}

/* ---- Lists -------------------------------------------------------------- */

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (
    words
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? "")
      .join("")
      .toUpperCase() || "?"
  )
}

function ListRow({
  lead,
  title,
  detail,
  end,
}: {
  lead: ReactNode
  title: ReactNode
  detail: ReactNode
  end?: ReactNode
}) {
  return (
    <li className="flex min-h-14 items-center gap-3">
      {lead}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-sm font-medium">{title}</span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </div>
      {end}
    </li>
  )
}

function OverdueInvoicesCard({ card }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const today = useBusinessToday()
  const { user } = useAuth()
  const canRemind = can(user, "delivery_request") && documentDeliveryOn(user)
  const receivables = useReceivables()
  const [reminding, setReminding] = useState<DueQueueRow | null>(null)
  const overdue = (receivables.data ?? [])
    .filter((row) => row.due_status === "overdue")
    .sort((a, b) => (b.due_on ?? "").localeCompare(a.due_on ?? ""))
  const shown = overdue.slice(0, rowsFor(card))
  return (
    <CardFrame
      title={title}
      actions={<CardLink to="/invoices" label={t("dashboard.link.invoices")} />}
    >
      {receivables.isPending ? (
        <CardState state="loading" />
      ) : receivables.isError ? (
        <CardState state="error" onRetry={() => void receivables.refetch()} />
      ) : !overdue.length ? (
        <CardState state="empty" emptyText={t("dashboard.noneOverdue")} />
      ) : (
        <ul aria-label={title} className="flex flex-col">
          {shown.map((row) => {
            const late =
              row.due_on && today ? daysBetween(row.due_on, today) : 0
            return (
              <ListRow
                key={row.document_id}
                lead={
                  <Avatar size="sm">
                    <AvatarFallback>{initials(row.party_name)}</AvatarFallback>
                  </Avatar>
                }
                title={<bdi>{row.party_name}</bdi>}
                detail={
                  <>
                    <bdi>{row.doc_number}</bdi> · {formatMoney(row.open_amount)}{" "}
                    ·{" "}
                    <span className="text-destructive-foreground">
                      {late === 1
                        ? t("dashboard.dayLate")
                        : t("dashboard.daysLate", { days: count.format(late) })}
                    </span>
                  </>
                }
                end={
                  canRemind && row.doc_type === "sale" ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="outline"
                            size="icon-sm"
                            aria-label={t("dashboard.remind", {
                              number: row.doc_number,
                            })}
                            onClick={() => setReminding(row)}
                          />
                        }
                      >
                        <HugeiconsIcon
                          icon={Notification03Icon}
                          aria-hidden="true"
                        />
                      </TooltipTrigger>
                      <TooltipContent>
                        {t("dashboard.remind", { number: row.doc_number })}
                      </TooltipContent>
                    </Tooltip>
                  ) : null
                }
              />
            )
          })}
        </ul>
      )}
      {reminding ? (
        <ReminderLauncher row={reminding} onClose={() => setReminding(null)} />
      ) : null}
    </CardFrame>
  )
}

/**
 * The invoice's own reminder dialog (the same as on the invoice), opened
 * once the invoice has loaded.
 */
function ReminderLauncher({
  row,
  onClose,
}: {
  row: DueQueueRow
  onClose: () => void
}) {
  const document = useQuery({
    queryKey: keys.document(row.document_id),
    queryFn: () => fetchDocument(row.document_id),
  })
  if (!document.data) return null
  return (
    <SendReminderDialog
      document={document.data}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      outstanding={row.open_amount}
    />
  )
}

function quantityText(value: string) {
  const number = chartNumber(value)
  return Number.isInteger(number)
    ? count.format(number)
    : number.toLocaleString("en", { maximumFractionDigits: 3 })
}

function RunningLowCard({ card }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const reorder = useReorder()
  const low = (reorder.data ?? [])
    .filter((row) => row.needs_reorder)
    .sort((a, b) => chartNumber(a.on_hand) - chartNumber(b.on_hand))
  const shown = low.slice(0, rowsFor(card))
  return (
    <CardFrame
      title={title}
      actions={<CardLink to="/catalog" label={t("dashboard.link.catalog")} />}
    >
      {reorder.isPending ? (
        <CardState state="loading" />
      ) : reorder.isError ? (
        <CardState state="error" onRetry={() => void reorder.refetch()} />
      ) : !low.length ? (
        <CardState state="empty" emptyText={t("dashboard.noneLow")} />
      ) : (
        <ul aria-label={title} className="flex flex-col">
          {shown.map((row) => {
            const out = chartNumber(row.on_hand) <= 0
            const name = row.variant_name
              ? `${row.product_name} ${row.variant_name}`
              : row.product_name
            return (
              <ListRow
                key={row.variant_id}
                lead={
                  <IconTile size="drawer">
                    <HugeiconsIcon
                      icon={PackageIcon}
                      size={16}
                      aria-hidden="true"
                    />
                  </IconTile>
                }
                title={<bdi>{name}</bdi>}
                detail={t("dashboard.left", {
                  left: quantityText(row.on_hand),
                  point: quantityText(row.reorder_point),
                })}
                end={
                  <Badge variant={out ? "error" : "warning"}>
                    {out ? t("dashboard.out") : t("dashboard.low")}
                  </Badge>
                }
              />
            )
          })}
        </ul>
      )}
    </CardFrame>
  )
}

function ActivityCard({ card }: CardProps) {
  const t = useT()
  const title = useTitle(card)
  const today = useBusinessToday()
  const activity = useQuery({
    queryKey: dashboardKeys.activity,
    queryFn: fetchRecentActivity,
    ...ONCE,
  })
  const events = activity.data?.events ?? []
  const shown = events.slice(0, rowsFor(card))
  const when = (at: string) => {
    const day = shopDay(at)
    if (day && today && day === today) return formatShopTime(new Date(at))
    if (day && today && daysBetween(day, today) === 1)
      return t("dashboard.yesterday")
    return day ?? ""
  }
  return (
    <CardFrame title={title}>
      {activity.isPending ? (
        <CardState state="loading" />
      ) : activity.isError ? (
        <CardState
          state={failedState(activity.error)}
          onRetry={() => void activity.refetch()}
        />
      ) : !events.length ? (
        <CardState state="empty" emptyText={t("dashboard.noActivity")} />
      ) : (
        <ul aria-label={title} className="flex flex-col">
          {shown.map((event) => (
            <li key={event.id} className="flex min-h-14 items-start gap-3 py-2">
              <span aria-hidden="true" className="flex h-5 items-center">
                <span className="size-2 shrink-0 rounded-full bg-chart-cyan" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate text-sm font-medium">
                  {event.summary}
                </span>
                {event.actor_name ? (
                  <span className="truncate text-xs text-muted-foreground">
                    <bdi>{event.actor_name}</bdi>
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {when(event.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  )
}
