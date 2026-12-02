import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { moneyEqual, zeroMoney } from "@/lib/money"
import { formatShop } from "@/lib/shop-time"
import type { ZReport, ZReportView } from "@/lib/types"
import { ORDER_TYPE_LABELS } from "@/features/sell/kitchen-ticket"

import { differenceKind, plainMethod } from "./cash-shift"
import { useZReport } from "./z-report-query"

type Row = readonly [label: string, value: string, count?: number]

function isZero(value: string) {
  return moneyEqual(value, zeroMoney())
}

/** Loads and shows a till's Z report; nothing for a till closed before Z reports. */
export function ZReportSection({
  sessionId,
  enabled = true,
}: {
  sessionId: string | null
  enabled?: boolean
}) {
  const query = useZReport(sessionId, enabled)
  if (!sessionId || !enabled) return null
  if (query.isPending)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        Loading the Z report…
      </p>
    )
  if (query.error)
    return (
      <ErrorAlert
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    )
  return <ZReportPanel view={query.data} />
}

/** A view the server could have sent; anything else shows nothing. */
function readableView(view: unknown): ZReportView | null {
  if (!view || typeof view !== "object") return null
  const { status, report } = view as { status?: unknown; report?: unknown }
  if (status === "unavailable") return view as ZReportView
  if (
    (status === "live" || status === "final") &&
    report &&
    typeof report === "object" &&
    "sales" in report &&
    "cash" in report
  )
    return view as ZReportView
  return null
}

export function ZReportPanel({ view: raw }: { view: ZReportView }) {
  const view = readableView(raw)
  if (!view) return null
  if (view.status === "unavailable") {
    return (
      <p className="text-sm text-muted-foreground">
        This till closed before Z reports, so it has none.
      </p>
    )
  }
  const report = view.report
  const title =
    view.status === "final" && report.z_number !== null
      ? `Z report ${report.z_number}`
      : "Shift so far"
  return (
    <RecordPanel
      aria-labelledby={`z-report-${report.session_id}`}
      render={<section />}
      padding="default"
      className="break-inside-avoid"
    >
      <SectionTitle id={`z-report-${report.session_id}`} level={3} size="sm">
        {title}
      </SectionTitle>
      <p className="mt-1 text-xs text-muted-foreground">
        {formatShop(report.opened_at)} to {formatShop(report.until)}
      </p>
      <ZRows label="Sales" rows={salesRows(report)} />
      {report.order_types.length > 0 ? (
        <ZRows
          label="Order types"
          rows={report.order_types.map(
            (row) =>
              [
                row.order_type === "other"
                  ? "Other"
                  : ORDER_TYPE_LABELS[row.order_type],
                row.total,
                row.count,
              ] as const
          )}
        />
      ) : null}
      {report.payments.length > 0 ? (
        <ZRows
          label="Payments"
          rows={report.payments.map(
            (row) => [plainMethod(row.method), row.amount] as const
          )}
        />
      ) : null}
      {report.returns.count > 0 || report.cancellations.count > 0 ? (
        <ZRows
          label="Returns and cancellations"
          rows={[
            ["Returns", report.returns.amount, report.returns.count],
            [
              "Cancellations",
              report.cancellations.amount,
              report.cancellations.count,
            ],
          ]}
        />
      ) : null}
      <ZRows label="Cash" rows={cashRows(report)} />
    </RecordPanel>
  )
}

function salesRows(report: ZReport): Row[] {
  const sales = report.sales
  const rows: Row[] = [["Items", sales.items, sales.count]]
  if (!isZero(sales.discounts)) rows.push(["Discounts", `-${sales.discounts}`])
  if (!isZero(sales.service_charge))
    rows.push(["Service charge", sales.service_charge])
  if (!isZero(sales.tips)) rows.push(["Tips", sales.tips])
  rows.push(["Net sales", sales.net_sales], ["Total taken", sales.total])
  if (sales.average_bill) rows.push(["Average bill", sales.average_bill])
  return rows
}

function cashRows(report: ZReport): Row[] {
  const cash = report.cash
  const rows: Row[] = [["Starting cash", cash.opening]]
  if (!isZero(cash.brought_in))
    rows.push(["Brought from the bank", cash.brought_in])
  if (!isZero(cash.taken_out)) rows.push(["Taken to the bank", cash.taken_out])
  if (!isZero(cash.tips_paid_out))
    rows.push(["Tips paid out", cash.tips_paid_out])
  rows.push(
    ["Cash taken and refunded", cash.cash_payments],
    ["Should be in the till", cash.expected]
  )
  if (cash.counted !== null) rows.push(["Counted", cash.counted])
  if (cash.variance !== null) {
    const kind = differenceKind(cash.variance)
    rows.push(
      kind.tone === "none"
        ? ["Difference", zeroMoney()]
        : [kind.tone === "short" ? "Short" : "Over", kind.amount]
    )
  }
  return rows
}

function ZRows({ label, rows }: { label: string; rows: readonly Row[] }) {
  return (
    <section aria-label={label} className="mt-4 border-t pt-3">
      <SectionTitle level={4} size="sm" className="mb-2">
        {label}
      </SectionTitle>
      <dl className="flex flex-col gap-1.5 text-sm">
        {rows.map(([name, value, count]) => (
          <div key={name} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">
              {name}
              {count !== undefined ? ` (${count})` : null}
            </dt>
            <dd>
              <MoneyText value={value} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
