import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"

import { FilterChecks } from "@/components/filter-fields"
import { formatMoney } from "@/lib/money"
import type { SalesSummary, SalesSummaryBucket } from "@/lib/types"
import {
  INVOICE_PAYMENT_FILTERS,
  type InvoicePaymentFilter,
} from "./invoice-search"
import { paymentFilterLabel } from "./invoice-views"

/**
 * Payment status chips for the Filter popover, any number pressed at once.
 * Each chip's count and amount (still owed for Open and Overdue, invoice
 * totals for Paid) come from the server summary for the same date scope;
 * none show while it loads or if it fails.
 */
export function PaymentStatusFilter({
  value,
  onChange,
  summary,
}: {
  value: readonly InvoicePaymentFilter[]
  onChange: (value: InvoicePaymentFilter[]) => void
  summary: SalesSummary | undefined
}) {
  return (
    <FilterChecks
      id="invoice-payment-filter"
      icon={CheckmarkCircle02Icon}
      label="Payment status"
      value={value}
      onChange={onChange}
      options={INVOICE_PAYMENT_FILTERS.map((state) => ({
        value: state,
        label: paymentFilterLabel(state),
        detail: bucketDetail(summary?.[state]),
      }))}
    />
  )
}

function bucketDetail(
  bucket: SalesSummaryBucket | undefined
): string | undefined {
  return bucket ? `${bucket.count} · ${formatMoney(bucket.amount)}` : undefined
}
