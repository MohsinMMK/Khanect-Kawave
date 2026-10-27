import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"

import { MoneyText } from "@/components/money-text"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchSalesSummary } from "@/lib/api"
import { formatMoney } from "@/lib/money"
import type { SalesSummary, SalesSummaryBucket } from "@/lib/types"
import { salesSummaryQueryKey } from "./invoice-followup-keys"
import type { InvoicePaymentFilter } from "./invoice-search"

/** Register date scope sent to the summary (inclusive Qatar dates). */
export type SummaryDateRange = { date_from?: string; date_to?: string }

const CARDS: readonly {
  value: InvoicePaymentFilter
  label: string
  /** What the amount sums: outstanding for open/overdue, totals for paid. */
  amountCaption: string
}[] = [
  { value: "open", label: "Open", amountCaption: "still owed" },
  { value: "overdue", label: "Overdue", amountCaption: "still owed" },
  { value: "paid", label: "Paid", amountCaption: "fully paid" },
]

function countText(count: number) {
  return `${count} ${count === 1 ? "invoice" : "invoices"}`
}

/**
 * Open / Overdue / Paid server totals above the invoice table. Each card is
 * also the payment filter: pressing it sets `payment`, pressing it again
 * clears it. The cards load and fail independently of the table, stay usable
 * as filters while their totals are unavailable, and never show a value the
 * server did not return.
 */
export function InvoiceSummaryCards({
  range,
  value,
  onChange,
  searchApplied,
}: {
  range: SummaryDateRange
  value: InvoicePaymentFilter | undefined
  onChange: (value: InvoicePaymentFilter | undefined) => void
  /** Search narrows the table but not the server totals; say so. */
  searchApplied: boolean
}) {
  const summary = useQuery({
    queryKey: salesSummaryQueryKey(range),
    queryFn: () => fetchSalesSummary(range),
  })
  return (
    <section
      aria-label="Invoice totals"
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="grid min-w-0 grid-cols-3 gap-2 sm:gap-3">
        {CARDS.map((card) => {
          const pressed = value === card.value
          return (
            <Button
              key={card.value}
              type="button"
              variant="summary-card"
              size="summary-card"
              aria-pressed={pressed}
              aria-label={`${card.label} invoices`}
              aria-describedby={`invoice-summary-${card.value}`}
              onClick={() => onChange(pressed ? undefined : card.value)}
            >
              <span className="flex min-w-0 items-center justify-between gap-1">
                <span className="text-sm font-medium">{card.label}</span>
                {pressed ? (
                  <HugeiconsIcon
                    icon={CheckmarkCircle02Icon}
                    aria-hidden="true"
                    className="text-primary"
                  />
                ) : null}
              </span>
              <span
                id={`invoice-summary-${card.value}`}
                className="flex min-w-0 flex-col gap-1"
              >
                <SummaryValue
                  bucket={summary.data?.[card.value]}
                  pending={summary.isPending}
                  caption={card.amountCaption}
                />
              </span>
            </Button>
          )
        })}
      </div>
      {summary.isError ? (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          Totals could not be loaded; the list below is unaffected.
          <Button
            type="button"
            variant="link"
            size="text-link"
            disabled={summary.isFetching}
            onClick={() => void summary.refetch()}
          >
            Retry totals
          </Button>
        </p>
      ) : summary.data ? (
        <SummaryScope summary={summary.data} searchApplied={searchApplied} />
      ) : null}
    </section>
  )
}

function SummaryValue({
  bucket,
  pending,
  caption,
}: {
  bucket: SalesSummaryBucket | undefined
  pending: boolean
  caption: string
}) {
  if (pending)
    return (
      <>
        <Skeleton className="h-5 w-full max-w-24" />
        <span className="sr-only">Loading total</span>
        <Skeleton className="h-3 w-14" />
      </>
    )
  if (!bucket)
    return <span className="text-sm text-muted-foreground">Unavailable</span>
  return (
    <>
      {/* One spoken sentence; the visual parts below are presentational. */}
      <span className="sr-only">
        {`${formatMoney(bucket.amount)} ${caption}, ${countText(bucket.count)}`}
      </span>
      <span aria-hidden="true" className="text-sm break-words sm:text-base">
        <MoneyText value={bucket.amount} />
      </span>
      <span aria-hidden="true" className="text-xs text-muted-foreground">
        {countText(bucket.count)}
        <span className="max-sm:hidden">{` · ${caption}`}</span>
      </span>
    </>
  )
}

function SummaryScope({
  summary,
  searchApplied,
}: {
  summary: SalesSummary
  searchApplied: boolean
}) {
  const dated = summary.date_from || summary.date_to
  return (
    <p className="text-xs text-muted-foreground">
      {dated ? "Totals for the selected date" : "Totals for all dates"}
      {searchApplied ? "; search does not narrow them" : ""}. Cancelled invoices
      are not counted.
    </p>
  )
}
