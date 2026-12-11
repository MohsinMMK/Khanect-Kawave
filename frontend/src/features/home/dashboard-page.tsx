import type { ReactNode } from "react"
import { DashboardCircleIcon } from "@hugeicons/core-free-icons"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { hourLabel } from "@/components/charts/chart-format"
import { HourColumns } from "@/components/charts/hour-columns"
import { RankedBars } from "@/components/charts/ranked-bars"
import { AmountFigure } from "@/components/money-text"
import { Button, buttonVariants } from "@/components/ui/button"
import { RecordPanel } from "@/components/ui/record-panel"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
} from "@/features/home/dashboard-period"
import { presetDates } from "@/features/reports/report-period"
import { fetchOperationalReport } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { divideMoney, formatMoney, sumMoney, zeroMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { OperationalReportKind, OperationalReportRow } from "@/lib/types"
import { useBusinessToday } from "@/lib/use-business-today"

const PERIOD_LABELS = {
  today: "dashboard.period.today",
  "last-7": "dashboard.period.last7",
  "last-30": "dashboard.period.last30",
} as const

/** How many rows a ranked list shows before pointing to Reports. */
const RANKED_ROWS = 8

const countFormat = new Intl.NumberFormat("en-GB")

/** A row's net sales as a number, for bar lengths only (figures stay exact). */
function netValue(row: OperationalReportRow) {
  return Number(row.net_sales ?? 0) || 0
}

/** One sales summary for the period; the previous one stays while it reloads. */
function useSalesSummary(
  kind: OperationalReportKind,
  dates: { from: string; to: string } | null,
  enabled = true
) {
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

/**
 * The Dashboard in Home (owner direction, 5 Dec 2026): the period's sales at
 * a glance from the operational reports, with no figures of its own. Net
 * sales, the sale count and the average sale lead; then sales by hour of
 * day, the top items, sections and, with delivery partners, channels. Cost
 * and margin stay in Reports. The period lives in the URL.
 */
export function DashboardPage({
  period,
  onPeriodChange,
}: {
  period: DashboardPeriod
  onPeriodChange: (period: DashboardPeriod) => void
}) {
  const t = useT()
  const today = useBusinessToday()
  const dates = today ? presetDates(period, today) : null
  const hours = useSalesSummary("sales_by_hour", dates)
  const items = useSalesSummary("sales_by_item", dates)
  const sections = useSalesSummary("sales_by_section", dates)
  const channels = useSalesSummary("sales_by_channel", dates)
  // Who sold what is the owner's and manager's to see.
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const staff = useSalesSummary("sales_by_cashier", dates, books)

  const hourRows = hours.data?.rows ?? []
  const salesCount = hourRows.reduce(
    (count, row) => count + (row.sales_count ?? 0),
    0
  )
  const netSales = hourRows.length
    ? sumMoney(hourRows.map((row) => row.net_sales ?? zeroMoney()))
    : zeroMoney()
  const averageSale = divideMoney(netSales, salesCount)
  const figure = (value: string) =>
    hours.isPending ? "…" : hours.isError ? "—" : value

  const ranked = (rows: readonly OperationalReportRow[]) =>
    rows.slice(0, RANKED_ROWS).map((row) => ({
      id: row.id,
      label: row.label ?? "",
      value: netValue(row),
      valueLabel: formatMoney(row.net_sales ?? zeroMoney()),
    }))
  const channelRows = channels.data?.rows ?? []

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        role="region"
        aria-label={t("dashboard.region")}
        title={t("nav.dashboard")}
        titleIcon={DashboardCircleIcon}
      />

      <ToggleGroup
        aria-label={t("dashboard.period")}
        variant="choice-chip"
        size="choice-chip"
        className="flex-wrap justify-start"
        value={[period]}
        onValueChange={(next: string[]) => {
          // Pressing the chosen chip again keeps it.
          const chosen = DASHBOARD_PERIODS.find((value) => value === next[0])
          if (chosen) onPeriodChange(chosen)
        }}
      >
        {DASHBOARD_PERIODS.map((value) => (
          <ToggleGroupItem key={value} value={value}>
            {t(PERIOD_LABELS[value])}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <section
        aria-label={t("dashboard.figures")}
        aria-busy={hours.isPlaceholderData || undefined}
        className={`grid gap-3 transition-opacity motion-reduce:transition-none sm:grid-cols-3 ${
          // A new period's figures are loading: the last ones stay, dimmed,
          // as the charts do, so they never read as the new period's.
          hours.isPlaceholderData ? "opacity-60" : ""
        }`}
      >
        <Figure title={t("dashboard.netSales")}>
          {figure(formatMoney(netSales))}
        </Figure>
        <Figure title={t("dashboard.salesCount")}>
          {figure(countFormat.format(salesCount))}
        </Figure>
        <Figure title={t("dashboard.averageSale")}>
          {figure(averageSale ? formatMoney(averageSale) : "—")}
        </Figure>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title={t("dashboard.byHour")}
          query={hours}
          empty={!hourRows.length}
          className="lg:col-span-2"
        >
          <HourColumns
            label={t("dashboard.byHour")}
            columns={hourRows.map((row) => ({
              hour: row.hour ?? 0,
              value: netValue(row),
              description: t("dashboard.hourValue", {
                hour: row.label ?? hourLabel(row.hour ?? 0),
                amount: formatMoney(row.net_sales ?? zeroMoney()),
                count: countFormat.format(row.sales_count ?? 0),
              }),
            }))}
          />
        </Card>
        <RankedCard
          title={t("dashboard.topItems")}
          query={items}
          rows={items.data?.rows ?? []}
          ranked={ranked}
        />
        <RankedCard
          title={t("dashboard.bySection")}
          query={sections}
          rows={sections.data?.rows ?? []}
          ranked={ranked}
        />
        {books ? (
          <RankedCard
            title={t("dashboard.byStaff")}
            query={staff}
            rows={staff.data?.rows ?? []}
            ranked={ranked}
          />
        ) : null}
        {/* Channels matter once a sale came through a delivery partner. */}
        {channelRows.some((row) => row.id !== "channel:") ? (
          <RankedCard
            title={t("dashboard.byChannel")}
            query={channels}
            rows={channelRows}
            ranked={ranked}
          />
        ) : null}
      </div>
    </div>
  )
}

/** A headline figure: its name over the amount, on the muted panel. */
function Figure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <RecordPanel
      variant="muted"
      padding="roomy"
      spacing="xs"
      className="flex flex-col"
    >
      <p className="text-sm text-muted-foreground">{title}</p>
      <AmountFigure>{children}</AmountFigure>
    </RecordPanel>
  )
}

type SummaryQuery = ReturnType<typeof useSalesSummary>

/**
 * A chart card: its title, then the chart, the empty line or a retry. While
 * a new period loads, the last chart stays, dimmed, so nothing jumps.
 */
function Card({
  title,
  query,
  empty,
  className,
  children,
}: {
  title: string
  query: SummaryQuery
  empty: boolean
  className?: string
  children: ReactNode
}) {
  const t = useT()
  return (
    <RecordPanel
      render={<section aria-label={title} />}
      variant="muted"
      padding="roomy"
      spacing="default"
      className={`flex flex-col ${className ?? ""}`}
    >
      <SectionTitle level={2} size="sm">
        {title}
      </SectionTitle>
      {query.isError ? (
        <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
          <p>{t("dashboard.unavailable")}</p>
          <Button
            variant="link"
            size="text-link"
            onClick={() => void query.refetch()}
          >
            {t("dashboard.retry")}
          </Button>
        </div>
      ) : query.isPending ? (
        <p className="text-sm text-muted-foreground">…</p>
      ) : empty ? (
        <p className="text-sm text-muted-foreground">{t("dashboard.empty")}</p>
      ) : (
        <div
          aria-busy={query.isPlaceholderData || undefined}
          className={
            query.isPlaceholderData
              ? "opacity-60 transition-opacity motion-reduce:transition-none"
              : "transition-opacity motion-reduce:transition-none"
          }
        >
          {children}
        </div>
      )}
    </RecordPanel>
  )
}

/** A card of ranked bars, its first rows, and a link to the rest in Reports. */
function RankedCard({
  title,
  query,
  rows,
  ranked,
}: {
  title: string
  query: SummaryQuery
  rows: readonly OperationalReportRow[]
  ranked: (
    rows: readonly OperationalReportRow[]
  ) => Parameters<typeof RankedBars>[0]["bars"]
}) {
  const t = useT()
  const hidden = rows.length - RANKED_ROWS
  return (
    <Card title={title} query={query} empty={!rows.length}>
      <RankedBars label={title} bars={ranked(rows)} />
      {hidden > 0 ? (
        <Link
          to="/reports"
          className={buttonVariants({
            variant: "link",
            size: "text-link",
            className: "mt-3",
          })}
        >
          {t("dashboard.more", { count: countFormat.format(hidden) })}
        </Link>
      ) : null}
    </Card>
  )
}
